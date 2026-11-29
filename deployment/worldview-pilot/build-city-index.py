#!/usr/bin/env python3
"""Make a static Worldview search index from the repo's Natural Earth packs.

Usage: python3 build-city-index.py REPO/src/data/local_data/natural_earth [OUTPUT]
No dependencies, no network. Input map unit polygons determine label context
only; no boundaries are shipped or used at runtime.
"""
import hashlib
import json
import math
from pathlib import Path
import sys
from collections import defaultdict
from functools import lru_cache

if len(sys.argv) not in (2, 3):
    raise SystemExit(__doc__)
base = Path(sys.argv[1])
dest = Path(sys.argv[2]) if len(sys.argv) == 3 else Path(__file__).with_name('worldview-cities.json')
sources = {}
def load(name):
    raw = (base/f'{name}.json').read_bytes()
    obj = json.loads(raw)
    sources[name] = {'source': obj['meta']['source'], 'sourceUrl': obj['meta']['url'],
                     'sourceSha256': obj['meta']['sha256'],
                     'derivedPackSha256': hashlib.sha256(raw).hexdigest()}
    if obj['meta'].get('mapUnits'):
        sources[name]['additionalSource'] = obj['meta']['mapUnits']
    return obj

@lru_cache(maxsize=2048)
def ring_points(ring, decimals):
    f = 10**decimals
    x = y = 0
    points = []
    for i in range(0, len(ring), 2):
        x += ring[i]
        y += ring[i+1]
        points.append((x/f,y/f))
    return tuple(points)

def contains(ring, x, y):
    inside = False
    x1, y1 = ring[-1]
    for x2, y2 in ring:
        if (y1 > y) != (y2 > y) and x < (x2-x1)*(y-y1)/(y2-y1)+x1:
            inside = not inside
        x1, y1 = x2, y2
    return inside

def shape_index(pack):
    index = defaultdict(list)
    for feature in pack['features']:
        d = feature.get('d', pack['meta']['decimals'])
        for part in feature['polygons']:
            if not part or len(part[0]) < 6:
                continue
            rings = tuple(tuple(r) for r in part if len(r) >= 6)
            pts = ring_points(rings[0], d)
            lowx = min(x for x, y in pts)
            lowy = min(y for x, y in pts)
            maxx = max(x for x, y in pts)
            maxy = max(y for x, y in pts)
            bbox = (lowx, lowy, maxx, maxy)
            for gx in range(math.floor(lowx/5), math.floor(maxx/5)+1):
                for gy in range(math.floor(lowy/5), math.floor(maxy/5)+1):
                    index[(gx,gy)].append((bbox, feature, rings, d))
    return index

def at(index, x, y, iso=None):
    matches = []
    for (l,b,r,t), feat, rings, d in index[(math.floor(x/5),math.floor(y/5))]:
        if iso and feat.get('iso2') != iso:
            continue
        if l<=x<=r and b<=y<=t and contains(ring_points(rings[0],d),x,y) and not any(contains(ring_points(h,d),x,y) for h in rings[1:]):
            matches.append(((r-l)*(t-b), feat))
    return min(matches, default=(0,{}), key=lambda m:m[0])[1]

def clean(name):
    return ' '.join((name or '').split())

def regionize(city, adm0, adm1):
    name, lat, lon, rank, pop = city
    country = at(adm0, lon, lat)
    division = at(adm1, lon, lat, country.get('iso2')) if country else at(adm1, lon, lat)
    # Natural Earth map units usually use a corresponding country label.
    # Preserve a constituent country as fallback context (England, Scotland, etc.).
    country_name = clean(country.get('country') or country.get('name') or division.get('country'))
    code = country.get('iso2') or division.get('iso2') or ''
    if code == '-99':
        code = ''
    if country_name == 'Cyprus No Mans Area':
        # Geographic label only: the fallback does not assert sovereignty.
        country_name, code = 'Cyprus', 'CY'
    constituent = clean(country.get('name')) if country.get('type') == 'Constituent country' else ''
    division_name = clean(division.get('name') or (country.get('name') if country.get('type')=='Constituent country' else ''))
    return (clean(name),lat,lon,rank,pop), (country_name,code,constituent), (division_name,division.get('postal') or '',division.get('iso') or '')

def indexer():
    values = []
    seen = {}
    def add(row):
        if not row[0]:
            return -1
        if row not in seen:
            seen[row]=len(seen)
            values.append(row)
        return seen[row]
    return values, add

cities = load('populated_places')
admin0 = shape_index(load('countries'))
admin1 = shape_index(load('states_provinces'))
countries, country_index = indexer()
divisions, division_index = indexer()
places=[]
for city in cities['places']:
    fields, country, division = regionize(city, admin0, admin1)
    places.append((*fields,country_index(country),division_index(division)))
data = {
    'schema':1,
    'source': 'Natural Earth',
    'license': 'Public domain',
    'licenseUrl': 'https://www.naturalearthdata.com/about/terms-of-use/',
    'credit': 'Made with Natural Earth',
    'upstreamCommit': cities['meta']['commit'],
    'sources': sources,
    'tables': {
        'countries': countries,
        'divisions': divisions,
        'places': places,
    },
}
dest.write_text(json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
print(f'{len(places):,} places; {len(countries)} country/map-unit labels; {len(divisions):,} division labels; {sum(i[5]<0 for i in places)} have no country join')
print(f'{dest.stat().st_size:,} bytes')
