const SecurityEvent = require('../models/SecurityEvent');
const BlockedIp = require('../models/BlockedIp');
const catchAsyncError = require('../middleware/catchAsyncError');
const { logSecurityEvent } = require('../middleware/security');
const { getClientIp } = require('../utils/clientInfo');

exports.dashboard = catchAsyncError(async (req, res) => {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [failedLogins, blockedReqs, critical, rateLimits, blockedIps, recent] =
    await Promise.all([
      SecurityEvent.countDocuments({ type: 'failed_login', createdAt: { $gte: since } }),
      SecurityEvent.countDocuments({
        type: { $in: ['waf_block', 'ip_blocked', 'login_lockout'] },
        createdAt: { $gte: since },
      }),
      SecurityEvent.countDocuments({ type: 'critical', createdAt: { $gte: since } }),
      SecurityEvent.countDocuments({ type: 'rate_limit', createdAt: { $gte: since } }),
      BlockedIp.find().sort({ createdAt: -1 }).limit(50).lean(),
      SecurityEvent.find().sort({ createdAt: -1 }).limit(40).lean(),
    ]);

  res.json({
    success: true,
    message: 'Security dashboard',
    data: {
      status: 'ok',
      totals: {
        failedLogins,
        blockedRequests: blockedReqs,
        criticalAlerts: critical,
        rateLimitHits: rateLimits,
        activeBlocks: blockedIps.length,
      },
      blockedIps,
      recent,
    },
  });
});

exports.blockIp = catchAsyncError(async (req, res) => {
  const ip = String(req.body?.ip || '').trim();
  if (!ip) {
    return res.status(400).json({ success: false, message: 'ip required' });
  }
  const reason = String(req.body?.reason || 'manual').slice(0, 200);
  const hours = Math.min(Math.max(Number(req.body?.hours) || 0, 0), 24 * 30);
  const expiresAt = hours ? new Date(Date.now() + hours * 3600 * 1000) : null;

  const row = await BlockedIp.findOneAndUpdate(
    { ip },
    {
      ip,
      reason,
      expiresAt,
      createdBy: req.user?.id || 'admin',
    },
    { upsert: true, new: true }
  );

  await logSecurityEvent({
    type: 'ip_blocked',
    ip,
    message: reason,
    meta: { by: req.user?.id, expiresAt },
  });

  res.json({ success: true, message: 'IP blocked', data: { blockedIp: row } });
});

exports.unblockIp = catchAsyncError(async (req, res) => {
  const ip = String(req.body?.ip || req.params.ip || '').trim();
  if (!ip) {
    return res.status(400).json({ success: false, message: 'ip required' });
  }
  await BlockedIp.deleteOne({ ip });
  await logSecurityEvent({
    type: 'ip_unblocked',
    ip,
    message: 'IP unblocked',
    meta: { by: req.user?.id },
  });
  res.json({ success: true, message: 'IP unblocked' });
});

exports.whoami = catchAsyncError(async (req, res) => {
  res.json({ success: true, data: { ip: getClientIp(req) } });
});
