const SecurityEvent = require('../models/SecurityEvent');
const BlockedIp = require('../models/BlockedIp');
const { getClientIp } = require('../utils/clientInfo');
const { logSecurityEvent } = require('./security');

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 8;
const LOCK_MS = 30 * 60 * 1000;

async function assertNotLocked(req, res) {
  const ip = getClientIp(req);
  const email = String(req.body?.email || '')
    .toLowerCase()
    .trim();

  const since = new Date(Date.now() - WINDOW_MS);
  const filter = {
    type: 'failed_login',
    createdAt: { $gte: since },
    $or: [{ ip }, ...(email ? [{ email }] : [])],
  };

  const fails = await SecurityEvent.countDocuments(filter);
  if (fails < MAX_FAILS) return { locked: false, ip, email };

  await logSecurityEvent({
    type: 'login_lockout',
    ip,
    email,
    path: req.originalUrl,
    message: `Login locked after ${fails} failures`,
  });

  const existing = await BlockedIp.findOne({ ip });
  if (!existing) {
    await BlockedIp.create({
      ip,
      reason: 'login_lockout',
      expiresAt: new Date(Date.now() + LOCK_MS),
      createdBy: 'login_lockout',
    });
  }

  res.status(429).json({
    success: false,
    message: 'Too many failed login attempts. Try again later.',
    error: 'LoginLockout',
  });
  return { locked: true, ip, email };
}

async function recordFailedLogin(ip, email, message) {
  await logSecurityEvent({
    type: 'failed_login',
    ip,
    email: email || undefined,
    message: message || 'Failed login',
    path: '/api/users/login',
    method: 'POST',
  });
}

module.exports = { assertNotLocked, recordFailedLogin, MAX_FAILS, WINDOW_MS };
