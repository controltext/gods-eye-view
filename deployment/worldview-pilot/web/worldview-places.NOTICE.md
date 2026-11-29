# Worldview pilot: offline city and coordinate lookup

## Files and integration

- **worldview-search.mjs**: pure browser/Node ESM. No dependencies, runtime fetch, telemetry, storage, or credentials. It is safe to initialize once and reuse for every keystroke.
- **worldview-cities.json**: 7,342 place points. Serve as an app-owned same-origin static JSON asset; let the HTTP server compress it. It is 360,487 bytes as generated, 158,484 bytes gzip -9. SHA-256: b92a03d17a6a16304af6a42231bf73bd37518144ace59ef5003ccb29e9878058.
- **worldview-search.test.mjs**: local behavior/provenance tests. Run: node --test worldview-search.test.mjs.
- **build-city-index.py**: deterministic offline converter. With the original application's pinned Natural Earth pack checkout: python3 build-city-index.py /path/to/checkout/src/data/local_data/natural_earth optional-output-path. No Python package install.

API:

- parseDecimalCoordinates(string) returns a single result or null, works before any city index loads.
- createWorldviewSearch(parsedJson) builds an index and returns search(query, { limit: 6 }). A search yields [] or frozen objects with { id, kind, label, lat, lon }. kind is 'place' or 'coordinate'. Display labels as text, not HTML.
- City match order is exact-name (geographic qualifiers respected), name prefix, then word match; unqualified homonyms returned with subdivisions/countries where known. A result should not move the map until selected; do not auto-fly to the first homonym.
- Handle loading/error of the static JSON separately from "No matches" and keep coordinate lookup available. Do not introduce a remote fallback for unmatched searches.
- Stable for this artifact, result IDs are not promises across regenerated index versions. Use coordinates when an internal share state needs to survive a rebuild.
- Use the courtesy credit **Made with Natural Earth** in Search or the portal credits.

## Coverage and limits

Natural Earth’s global **1:10m Populated Places Simple** samples settlements by cartographic significance. It includes capitals and major cities plus selected towns. It is not an address, building, IP, person, full POI, or country-level search catalog. Named points are rounded to three decimal degrees by the original pack (~110 m latitude); they are city points, not precise locations within a city. Regional context is derived from the same source's simplified admin-0/map units and admin-1 polygons. Ignore any inference of authoritative boundaries from the display labels. A small number of points (85 here) did not spatially join a country/map unit due to data and simplified boundaries; their labels show coordinates instead of guessing. Homonymous labels within the same divisions also get coordinates.

Examples: Minneapolis; Saint Paul, MN; Springfield, Illinois; São Paulo (with or without accents); London, Ontario; 44.944, -93.085. Signed decimal coordinates use **latitude, longitude**, optional comma, ranges [-90,90] and [-180,180]. DMS, altitude, UTM, MGRS, Geo URIs, exponent notation and decimal comma are intentionally outside this pilot’s parser. No credentials, provider rate/quota/billing, or privacy externality from the queries themselves; the site still serves its own assets.

## Provenance and license

Natural Earth's own [Terms of Use](https://www.naturalearthdata.com/about/terms-of-use/) place its vector data in the public domain and explicitly permit commercial use and redistribution. The [Populated Places dataset page](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/) confirms dataset coverage. The plus-level administrative label data is used solely for disambiguation, not as a rendered border.

All original data packs derive from the pinned Natural Earth vector repository revision ca96624a56bd078437bca8184e78163e5039ad19. This artifact was generated locally from the original app’s existing public-domain packs, not inferred from provider metadata or constructed by scraping/searching live places. The static JSON records original pins, dataset SHA-256 hashes, and the local derived pack file hashes for the places, country and subdivision data. For original curation details see the original app’s src/data/local_data/natural_earth/README.md. The one geographic naming normalization is using "Cyprus" for the map unit named "Cyprus No Mans Area"; no point or boundary is moved.

## Tests

Seven tests pass against the entire real dataset: provenance and schema/ranges, strict decimal parsing, invalid values, qualified/ambiguous names and local examples, accent and worldwide coverage, capped result size and malformed inputs, and behavior while fetch throws. These test the library, not iframe/browser navigation or the staging deployment.

## Regional context overlay

The Worldview pilot's context layer uses generalized country and first-level
administrative outlines from the repository's Natural Earth 10m packs, and
selected lakes and river centerlines from Natural Earth's public-domain 50m
physical data. The view is for reference, not an authoritative representation
of boundaries or waterways. It does not supply street routes or imagery.

- Natural Earth [terms of use](https://www.naturalearthdata.com/about/terms-of-use/)
- Natural Earth [50m physical vectors](https://www.naturalearthdata.com/downloads/50m-physical-vectors/)
- Archive source for the two hydro files: [natural-earth-vector](https://github.com/nvkelso/natural-earth-vector/tree/ca96624a56bd078437bca8184e78163e5039ad19/geojson), commit ca96624a56bd078437bca8184e78163e5039ad19.
- Regenerate by supplying the pinned `ne_50m_lakes.geojson` and `ne_50m_rivers_lake_centerlines.geojson`
  files in a single approved local directory and running `python deployment/worldview-pilot/build-region-lines.py DIRECTORY`
  from the repository root. The script checks both pinned SHA-256 digests. Runtime uses only the shipped,
  bounded JSON. No remote tile service, paid map provider, or credential is added.
