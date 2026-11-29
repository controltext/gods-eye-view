"""Import only NOAA/NWS published centroid fields, from fixed local archives.

Usage: python scripts/import-pilot-nws-zones.py /path/to/archives > server/pilot/nws-zone-centroids.json
Download/archive sources are recorded in SOURCES below. No download at app runtime.
"""

import hashlib
import json
from pathlib import Path
import re
import struct
import sys
import zipfile

BASE = "https://www.weather.gov/source/gis/Shapefiles/"
SOURCES = (
    ("WSOM/z_16ap26.zip", "004dc6501dc3d50e7b36652cb9d02bd3", 4157, "forecast"),
    ("County/c_16ap26.zip", "734d75df3791bdc0cbb29fd6ed75a387", 3352, "county"),
    ("WSOM/mz16ap26.zip", "f191552ac0810b4bc4d11b46a87c2aeb", 569, "marine"),
    ("WSOM/oz16ap26.zip", "aa39c4bca11fcb4d949078cef292fd7d", 130, "marine"),
    ("WSOM/hz17fe26.zip", "9d89a9b2c485418a2848861cf047eb6c", 5, "marine"),
)


def read_dbf(folder, source, digest, count):
    archive = folder / Path(source).name
    if archive.stat().st_size > 60_000_000:
        raise ValueError(f"Archive is too large: {archive.name}")
    with archive.open("rb") as stream:
        if hashlib.file_digest(stream, "md5").hexdigest() != digest:
            raise ValueError(f"Official checksum mismatch: {archive.name}")
    with zipfile.ZipFile(archive) as zipped:
        files = [name for name in zipped.namelist() if name.lower().endswith(".dbf")]
        if len(files) != 1 or zipped.getinfo(files[0]).file_size > 3_000_000:
            raise ValueError(f"Unexpected archive contents: {archive.name}")
        raw = zipped.read(files[0])
    total, header, size = struct.unpack_from("<IHH", raw, 4)
    if total != count or header + total * size > len(raw):
        raise ValueError(f"Invalid DBF bounds: {archive.name}")
    fields, offset = {}, 1
    for start in range(32, header - 1, 32):
        name = raw[start : start + 11].split(b"\0")[0].decode("ascii").upper()
        width = raw[start + 16]
        fields[name] = offset, offset + width
        offset += width
    if offset != size:
        raise ValueError(f"Unexpected DBF record widths: {archive.name}")
    for i in range(total):
        start = header + i * size
        if raw[start] != 32:
            raise ValueError(f"Unrecognized DBF row: {archive.name}")

        def get(key):
            a, b = fields[key]
            return raw[start + a : start + b].decode("ascii").strip()

        yield get


def main():
    points, ambiguous = {}, set()
    for source, digest, count, kind in SOURCES:
        for field in read_dbf(Path(sys.argv[1]), source, digest, count):
            if kind == "county":
                fips = field("FIPS")
                if not re.fullmatch(r"[0-9]{5}", fips):
                    continue
                key = field("STATE") + "C" + fips[-3:]
            elif kind == "forecast":
                key = field("STATE") + "Z" + field("ZONE").zfill(3)
            else:
                key = field("ID")
            if not re.fullmatch(r"[A-Z]{2}[CZ][0-9]{3}", key):
                continue
            try:
                lon, lat = float(field("LON")), float(field("LAT"))
            except ValueError:
                continue
            if not (-180 <= lon <= 180 and -90 <= lat <= 90) or (lon, lat) == (0, 0):
                continue
            value = [round(lon, 5), round(lat, 5)]
            if key in points and points[key] != value:
                ambiguous.add(key)
            points[key] = value
    for key in ambiguous:
        del points[key]  # Do not invent a single point for conflicting IDs.
    if not 7000 <= len(points) <= 9000:
        raise ValueError("Unexpected centroid coverage")
    meta = {
        "source": "NOAA/NWS AWIPS basemap files (published centroids only)",
        "sourceUrls": [BASE + source for source, *_ in SOURCES],
        "releaseDates": ["2026-04-16", "2026-02-17"],
    }
    print(json.dumps({**meta, "points": dict(sorted(points.items()))}, separators=(",", ":")))


if __name__ == "__main__":
    main()
