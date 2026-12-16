const crypto = require('crypto');

/** Approximate timezone → country (no external geo API). */
const TZ_COUNTRY = {
  'Asia/Karachi': 'Pakistan',
  'Asia/Kolkata': 'India',
  'Asia/Dubai': 'UAE',
  'Asia/Riyadh': 'Saudi Arabia',
  'Asia/Qatar': 'Qatar',
  'Asia/Kuwait': 'Kuwait',
  'Asia/Singapore': 'Singapore',
  'Asia/Tokyo': 'Japan',
  'Asia/Shanghai': 'China',
  'Asia/Hong_Kong': 'Hong Kong',
  'Europe/London': 'United Kingdom',
  'Europe/Paris': 'France',
  'Europe/Berlin': 'Germany',
  'America/New_York': 'United States',
  'America/Chicago': 'United States',
  'America/Denver': 'United States',
  'America/Los_Angeles': 'United States',
  'America/Toronto': 'Canada',
  'Australia/Sydney': 'Australia',
};

function getClientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  if (typeof xf === 'string' && xf.length) {
    return xf.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function parseUa(ua = '') {
  const s = String(ua || '');
  let browser = 'Unknown';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/Chrome\//i.test(s) && !/Chromium/i.test(s)) browser = 'Chrome';
  else if (/Firefox\//i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s) && !/Chrome/i.test(s)) browser = 'Safari';
  else if (/MSIE|Trident/i.test(s)) browser = 'IE';

  let os = 'Unknown';
  if (/Windows NT/i.test(s)) os = 'Windows';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Mac OS X/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  const device = /Mobile|Android|iPhone|iPad/i.test(s) ? 'mobile' : 'desktop';
  return { browser, os, device };
}

function visitorKey(ip, ua) {
  return crypto.createHash('sha256').update(`${ip}|${ua || ''}`).digest('hex').slice(0, 32);
}

function countryFromTimezone(tz) {
  if (!tz || typeof tz !== 'string') return null;
  return TZ_COUNTRY[tz] || null;
}

function parseReferrer(ref) {
  if (!ref || typeof ref !== 'string') return 'direct';
  try {
    const host = new URL(ref).hostname.replace(/^www\./, '').toLowerCase();
    if (/google\./.test(host)) return 'google';
    if (/facebook\.|fb\./.test(host)) return 'facebook';
    if (/instagram\./.test(host)) return 'instagram';
    if (/linkedin\./.test(host)) return 'linkedin';
    if (/twitter\.|x\.com/.test(host)) return 'twitter';
    if (/youtube\./.test(host)) return 'youtube';
    if (/bing\./.test(host)) return 'bing';
    return host || 'referral';
  } catch {
    return 'referral';
  }
}

module.exports = {
  getClientIp,
  parseUa,
  visitorKey,
  countryFromTimezone,
  parseReferrer,
};
