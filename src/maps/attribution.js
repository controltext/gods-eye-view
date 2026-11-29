/**
 * @module maps/attribution
 * @description The on-map credits of the map stacks' sources, and Esri
 * World Imagery's tile address, which the globe and the card previews share.
 */

// Attribution and service rights are documented in DATA_SOURCES.md.
/** Esri World Imagery's tiles; Stories' card images draw from the same. */
export const WORLDVIEW_PUBLIC_MAP = (typeof __GEV_WORLDVIEW_PUBLIC_BUILD__ !== "undefined" && __GEV_WORLDVIEW_PUBLIC_BUILD__);
const NASA_CREDIT = 'NASA Earth Observatory · NASA GIBS / ESDIS (2004 composite)';
export const ESRI_TILES = WORLDVIEW_PUBLIC_MAP
  ? 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg'
  : 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const PUBLIC_IMAGERY_MAX_LEVEL = 8;
/** Esri World Imagery's credit line, as plain text. */
export const ESRI_IMAGERY_CREDIT = WORLDVIEW_PUBLIC_MAP ? NASA_CREDIT :
  'Powered by Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community';
export const ESRI_ATTRIBUTION_HTML = WORLDVIEW_PUBLIC_MAP
  ? '<a href="https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/" target="_blank" rel="noopener">NASA Earth Observatory · NASA GIBS / ESDIS</a>'
  : '<a href="https://www.esri.com" target="_blank" rel="noopener">Powered by Esri</a>';
