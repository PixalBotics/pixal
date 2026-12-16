const BlockedIp = require('../models/BlockedIp');
const SecurityEvent = require('../models/SecurityEvent');
const { getClientIp } = require('../utils/clientInfo');

const SUSPICIOUS =
  /(\.\.|\/\.env|wp-admin|wp-login|phpmyadmin|\/vendor\/phpunit|\/\.git|\/xmlrpc\.php|<script|union\s+select|\$where|\$ne\b)/i;

async function logSecurityEvent(payload) {
  try {
    await SecurityEvent.create(payload);
  } catch {
    // never break the request for logging failures
  }
}

function blockedIpMiddleware(req, res, next) {
  const ip = getClientIp(req);
  BlockedIp.findOne({ ip })
    .then((row) => {
      if (!row) return next();
      if (row.expiresAt && row.expiresAt < new Date()) {
        return BlockedIp.deleteOne({ _id: row._id }).then(() => next());
      }
      return res.status(403).json({
        success: false,
        message: 'Access denied',
        error: 'IpBlocked',
      });
    })
    .catch(() => next());
}

function wafLite(req, res, next) {
  const hay = `${req.originalUrl || ''} ${JSON.stringify(req.query || {})}`;
  if (!SUSPICIOUS.test(hay)) return next();

  const ip = getClientIp(req);
  logSecurityEvent({
    type: 'waf_block',
    ip,
    path: req.originalUrl,
    method: req.method,
    message: 'Suspicious request blocked',
  });
  return res.status(403).json({
    success: false,
    message: 'Request blocked',
    error: 'WafBlock',
  });
}

module.exports = {
  blockedIpMiddleware,
  wafLite,
  logSecurityEvent,
};
