const geoip = require('geoip-lite');
const { countryFromTimezone } = require('./clientInfo');

/** Local MaxMind-derived DB via geoip-lite (no external API call). */
function lookupIp(ip) {
  if (!ip || ip === 'unknown' || ip === '::1' || ip === '127.0.0.1') {
    return { country: null, city: null, region: null };
  }
  // Strip IPv4-mapped IPv6 prefix
  const clean = String(ip).replace(/^::ffff:/i, '');
  try {
    const g = geoip.lookup(clean);
    if (!g) return { country: null, city: null, region: null };
    return {
      country: g.country || null,
      city: g.city || null,
      region: Array.isArray(g.region) ? g.region[0] : g.region || null,
    };
  } catch {
    return { country: null, city: null, region: null };
  }
}

function resolveLocation(ip, timezone) {
  const geo = lookupIp(ip);
  return {
    country: geo.country || countryFromTimezone(timezone) || null,
    city: geo.city || null,
    region: geo.region || null,
  };
}

module.exports = { lookupIp, resolveLocation };
