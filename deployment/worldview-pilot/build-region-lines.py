"""Build the zoomed-out contextual lines used by the isolated Worldview pilot."""
from pathlib import Path
import json
import sys
from hashlib import sha256

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent.parent / "src/data/local_data/natural_earth"


def simplify(line, threshold):
    keep, work = {0, len(line) - 1}, [(0, len(line) - 1)]
    while work:
        i, j = work.pop()
        ax, ay = line[i]
        bx, by = line[j]
        dx, dy = bx - ax, by - ay
        length = dx * dx + dy * dy
        largest, k = threshold * threshold, None
        for idx in range(i + 1, j):
            x, y = line[idx]
            t = min(1, max(0, ((x - ax) * dx + (y - ay) * dy) / length)) if length else 0
            distance = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2
            if distance > largest:
                largest, k = distance, idx
        if k is not None:
            keep.add(k)
            work.extend(((i, k), (k, j)))
    return [line[i] for i in sorted(keep)]


def rings(filename):
    pack = json.loads((SOURCE / filename).read_text())
    scale = 10 ** pack["meta"]["decimals"]
    for feature in pack["features"]:
        for polygon in feature["polygons"]:
            encoded = polygon[0]
            line = []
            x = y = 0
            for i in range(0, len(encoded), 2):
                x += encoded[i]
                y += encoded[i + 1]
                line.append((x / scale, y / scale))
            if line and line[0] != line[-1]:
                line.append(line[0])
            yield line


def line_parts(line):
    start = 0
    for i in range(1, len(line)):
        if abs(line[i - 1][0] - line[i][0]) > 180:
            yield line[start:i]
            start = i
    yield line[start:]


def hydro(path, expected_sha):
    if sha256(path.read_bytes()).hexdigest() != expected_sha:
        raise ValueError(f'Unexpected Natural Earth snapshot: {path.name}')
    for feature in json.loads(path.read_text())["features"]:
        geometry = feature.get("geometry") or {}
        kind, c = geometry.get("type"), geometry.get("coordinates")
        if kind == "LineString":
            yield c
        elif kind == "MultiLineString":
            yield from c
        elif kind == "Polygon":
            yield c[0]
        elif kind == "MultiPolygon":
            yield from (poly[0] for poly in c)


def layer(source, tolerance, minimum_span):
    out = []
    for ring in source:
        for part in line_parts(ring):
            if len(part) < 3:
                continue
            xx, yy = zip(*part)
            if max(max(xx) - min(xx), max(yy) - min(yy)) < minimum_span:
                continue
            simple = simplify(part, tolerance)
            coords = []
            for x, y in simple:
                point = (round(x * 100), round(y * 100))
                if not coords or coords[-1] != point:
                    coords.append(point)
            if len(coords) >= 2:
                xs, ys = zip(*coords)
                prev = (0, 0)
                deltas = []
                for x, y in coords:
                    deltas.extend((x - prev[0], y - prev[1]))
                    prev = (x, y)
                out.append([min(xs), min(ys), max(xs), max(ys), deltas])
    return out


def main():
    external = Path(sys.argv[1])
    lakes_sha = "d350b75978b26fe839b797c2c529b2fb8f47fb3983c03f4964e36d5df9378a52"
    rivers_sha = "f286e0ce978fde999ca2d7a78c764be08542e19b63cded52b05c12d5173ccc51"
    out = {
        "schema": 1,
        "source": "Natural Earth 10m admin 0 and admin 1, generalized to regional context",
        "license": "https://www.naturalearthdata.com/about/terms-of-use/",
        "country": layer(rings("countries.json"), 0.08, 0.5),
        "region": layer(rings("states_provinces.json"), 0.105, 0.78),
        "lake": layer(hydro(external / "ne_50m_lakes.geojson", lakes_sha), 0.04, 0.4),
        "river": layer(hydro(external / "ne_50m_rivers_lake_centerlines.geojson", rivers_sha), 0.05, 0.45),
    }
    data = json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n"
    if len(data.encode()) > 1_150_000:
        raise ValueError("Region asset exceeds browser budget")
    (HERE / "web/worldview-regions.json").write_text(data)


if __name__ == "__main__":
    main()
