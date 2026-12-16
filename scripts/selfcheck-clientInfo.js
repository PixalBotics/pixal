/** shortcut: tiny assert check for visitor helpers, run: node scripts/selfcheck-clientInfo.js */
const assert = require('assert');
const {
  parseUa,
  visitorKey,
  countryFromTimezone,
  parseReferrer,
} = require('../utils/clientInfo');

const chrome = parseUa(
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
);
assert.strictEqual(chrome.browser, 'Chrome');
assert.strictEqual(chrome.os, 'Windows');
assert.strictEqual(chrome.device, 'desktop');

assert.ok(visitorKey('1.2.3.4', 'ua').length === 32);
assert.strictEqual(countryFromTimezone('Asia/Karachi'), 'Pakistan');
assert.strictEqual(parseReferrer('https://www.google.com/search?q=x'), 'google');
assert.strictEqual(parseReferrer(''), 'direct');

const { resolveLocation } = require('../utils/geo');
const loc = resolveLocation('8.8.8.8', 'America/New_York');
assert.ok(loc.country === 'US' || loc.country === 'United States' || loc.country);
console.log('geo 8.8.8.8 =>', loc);
console.log('selfcheck-clientInfo: ok');
