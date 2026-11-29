import { embedFramingPlugin } from '../../build/embed-framing.js';

// Never accept wildcards, broad schemes, paths, credentials, or whitespace
// inside an origin. The production document defaults to unframable.
export function portalParentOrigins(value = '') {
  if (!value.trim()) return [];
  const entries = value.trim().split(/\s+/);
  for (const entry of entries) {
    let url;
    try {
      url = new URL(entry);
    } catch {
      throw new Error('GEV_PORTAL_PARENT_ORIGINS requires exact HTTPS origins');
    }
    if (
      url.protocol !== 'https:' ||
      url.origin !== entry ||
      !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(
        url.hostname,
      )
    )
      throw new Error('GEV_PORTAL_PARENT_ORIGINS requires exact HTTPS origins');
  }
  return [...new Set(entries)];
}

export function isPortalDocumentRequest(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (req.url?.split('?', 1)[0] !== '/') return false;
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return false;
  }
  if (url.origin !== 'http://localhost') return false;
  return (
    url.pathname === '/' &&
    url.searchParams.getAll('embed').join(',') === '1' &&
    url.searchParams.getAll('portal').join(',') === '1'
  );
}

export function portalFramingPlugin(
  value = process.env.GEV_PORTAL_PARENT_ORIGINS || '',
) {
  const ancestors = portalParentOrigins(value);
  if (!ancestors.length) return { name: 'portal-framing-disabled' };
  return embedFramingPlugin({
    ancestors: ancestors.join(' '),
    matchRequest: isPortalDocumentRequest,
    onMatched(_req, res) {
      res.setHeader(
        'Permissions-Policy',
        'camera=(), microphone=(), geolocation=()',
      );
    },
  });
}
