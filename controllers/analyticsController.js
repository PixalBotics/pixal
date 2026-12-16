const VisitorEvent = require('../models/VisitorEvent');
const SessionReplay = require('../models/SessionReplay');
const Contact = require('../models/Contact');
const catchAsyncError = require('../middleware/catchAsyncError');
const {
  getClientIp,
  parseUa,
  visitorKey,
  parseReferrer,
} = require('../utils/clientInfo');
const { resolveLocation } = require('../utils/geo');

const MAX_REPLAY_EVENTS = Number(process.env.REPLAY_MAX_EVENTS) || 4000;
const MAX_REPLAY_BATCH = 200;

function clampStr(v, max) {
  if (v == null) return undefined;
  const s = String(v).slice(0, max);
  return s.length ? s : undefined;
}

exports.track = catchAsyncError(async (req, res) => {
  const ip = getClientIp(req);
  const ua = clampStr(req.headers['user-agent'], 500) || '';
  const { browser, os, device } = parseUa(ua);
  const body = req.body || {};

  const type = ['pageview', 'heartbeat', 'click', 'unload'].includes(body.type)
    ? body.type
    : 'pageview';
  const path = clampStr(body.path, 500) || '/';
  const referrer = clampStr(body.referrer, 500);
  const timezone = clampStr(body.timezone, 80);
  const language = clampStr(body.language || req.headers['accept-language'], 40);
  const sessionId = clampStr(body.sessionId, 64) || visitorKey(ip, ua).slice(0, 16);
  const durationMs = Math.min(Math.max(Number(body.durationMs) || 0, 0), 1000 * 60 * 60);
  const clickTarget = clampStr(body.clickTarget, 200);
  const loc = resolveLocation(ip, timezone);

  const doc = await VisitorEvent.create({
    type,
    visitorKey: visitorKey(ip, ua),
    sessionId,
    ip,
    path,
    referrer,
    referrerSource: parseReferrer(referrer),
    browser,
    os,
    device,
    country: loc.country || undefined,
    city: loc.city || clampStr(body.city, 80) || undefined,
    timezone,
    language,
    durationMs,
    clickTarget,
    userAgent: ua,
  });

  res.status(202).json({ success: true, id: doc._id });
});

/** Append rrweb events for a session (self-hosted replay). */
exports.replayCollect = catchAsyncError(async (req, res) => {
  const ip = getClientIp(req);
  const ua = clampStr(req.headers['user-agent'], 500) || '';
  const { browser, os, device } = parseUa(ua);
  const body = req.body || {};
  const sessionId = clampStr(body.sessionId, 64);
  if (!sessionId) {
    return res.status(400).json({ success: false, message: 'sessionId required' });
  }

  let events = Array.isArray(body.events) ? body.events : [];
  if (events.length > MAX_REPLAY_BATCH) events = events.slice(0, MAX_REPLAY_BATCH);

  const path = clampStr(body.path, 500);
  const timezone = clampStr(body.timezone, 80);
  const loc = resolveLocation(ip, timezone);
  const vKey = visitorKey(ip, ua);

  let doc = await SessionReplay.findOne({ sessionId });
  if (!doc) {
    doc = new SessionReplay({
      sessionId,
      visitorKey: vKey,
      ip,
      country: loc.country || undefined,
      city: loc.city || undefined,
      browser,
      os,
      device,
      startPath: path,
      lastPath: path,
      events: [],
      eventCount: 0,
    });
  }

  if (doc.eventCount >= MAX_REPLAY_EVENTS) {
    return res.status(202).json({ success: true, capped: true, eventCount: doc.eventCount });
  }

  const room = MAX_REPLAY_EVENTS - doc.eventCount;
  const toAdd = events.slice(0, room);
  if (toAdd.length) {
    doc.events.push(...toAdd);
    doc.eventCount += toAdd.length;
  }
  doc.lastEventAt = new Date();
  doc.visitorKey = vKey;
  doc.ip = ip;
  if (loc.country) doc.country = loc.country;
  if (loc.city) doc.city = loc.city;
  if (path) doc.lastPath = path;
  if (!doc.startPath && path) doc.startPath = path;

  await doc.save();
  res.status(202).json({
    success: true,
    eventCount: doc.eventCount,
    capped: doc.eventCount >= MAX_REPLAY_EVENTS,
  });
});

exports.listReplays = catchAsyncError(async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 90);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const limit = Math.min(parseInt(req.query.limit, 10) || 40, 100);

  const rows = await SessionReplay.find({ lastEventAt: { $gte: since } })
    .select('-events')
    .sort({ lastEventAt: -1 })
    .limit(limit)
    .lean();

  res.json({
    success: true,
    message: 'Session replays',
    data: { replays: rows },
  });
});

exports.getReplay = catchAsyncError(async (req, res) => {
  const sessionId = String(req.params.sessionId || '').trim();
  const doc = await SessionReplay.findOne({ sessionId }).lean();
  if (!doc) {
    return res.status(404).json({ success: false, message: 'Replay not found' });
  }
  res.json({ success: true, data: { replay: doc } });
});

exports.dashboard = catchAsyncError(async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 90);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const match = { createdAt: { $gte: since } };
  const pageviews = { ...match, type: 'pageview' };

  const [
    totalPageviews,
    uniqueVisitors,
    topPages,
    topSources,
    devices,
    browsers,
    countries,
    recent,
    clickCount,
    durationAgg,
    replayCount,
  ] = await Promise.all([
    VisitorEvent.countDocuments(pageviews),
    VisitorEvent.distinct('visitorKey', pageviews).then((a) => a.length),
    VisitorEvent.aggregate([
      { $match: pageviews },
      { $group: { _id: '$path', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 15 },
    ]),
    VisitorEvent.aggregate([
      { $match: pageviews },
      { $group: { _id: '$referrerSource', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]),
    VisitorEvent.aggregate([
      { $match: pageviews },
      { $group: { _id: '$device', count: { $sum: 1 } } },
    ]),
    VisitorEvent.aggregate([
      { $match: pageviews },
      { $group: { _id: '$browser', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 },
    ]),
    VisitorEvent.aggregate([
      { $match: { ...pageviews, country: { $nin: [null, ''] } } },
      { $group: { _id: '$country', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]),
    VisitorEvent.find(match).sort({ createdAt: -1 }).limit(50).lean(),
    VisitorEvent.countDocuments({ ...match, type: 'click' }),
    VisitorEvent.aggregate([
      { $match: { ...match, type: 'unload', durationMs: { $gt: 0 } } },
      { $group: { _id: null, avgMs: { $avg: '$durationMs' }, totalMs: { $sum: '$durationMs' } } },
    ]),
    SessionReplay.countDocuments({ lastEventAt: { $gte: since } }),
  ]);

  // Returning ≈ visitorKeys with pageviews on >1 distinct UTC day in window
  const returningAgg = await VisitorEvent.aggregate([
    { $match: pageviews },
    {
      $group: {
        _id: '$visitorKey',
        days: { $addToSet: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } } },
      },
    },
    { $project: { dayCount: { $size: '$days' } } },
    { $match: { dayCount: { $gte: 2 } } },
    { $count: 'n' },
  ]);

  // One row per IP: hits, active days, fingerprint bits
  const byIpRaw = await VisitorEvent.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$ip',
        hits: { $sum: 1 },
        pageviews: {
          $sum: { $cond: [{ $eq: ['$type', 'pageview'] }, 1, 0] },
        },
        clicks: {
          $sum: { $cond: [{ $eq: ['$type', 'click'] }, 1, 0] },
        },
        dayKeys: {
          $addToSet: {
            $dateToString: { format: '%Y-%m-%d', date: '$createdAt' },
          },
        },
        firstSeen: { $min: '$createdAt' },
        lastSeen: { $max: '$createdAt' },
        browsers: { $addToSet: '$browser' },
        oses: { $addToSet: '$os' },
        devices: { $addToSet: '$device' },
        countries: { $addToSet: '$country' },
        cities: { $addToSet: '$city' },
        timezones: { $addToSet: '$timezone' },
        languages: { $addToSet: '$language' },
        paths: { $addToSet: '$path' },
        visitorKeys: { $addToSet: '$visitorKey' },
        userAgents: { $addToSet: '$userAgent' },
        referrers: { $addToSet: '$referrerSource' },
      },
    },
    {
      $project: {
        _id: 0,
        ip: '$_id',
        hits: 1,
        pageviews: 1,
        clicks: 1,
        daysActive: { $size: '$dayKeys' },
        firstSeen: 1,
        lastSeen: 1,
        browsers: 1,
        oses: 1,
        devices: 1,
        countries: 1,
        cities: 1,
        timezones: 1,
        languages: 1,
        paths: { $slice: ['$paths', 12] },
        visitorKeys: 1,
        userAgents: { $slice: ['$userAgents', 3] },
        referrers: 1,
      },
    },
    { $sort: { lastSeen: -1 } },
    { $limit: 80 },
  ]);

  const ips = byIpRaw.map((r) => r.ip).filter((ip) => ip && ip !== 'unknown');
  const contacts =
    ips.length > 0
      ? await Contact.find({ ip: { $in: ips } })
          .select('name email phone subject ip createdAt')
          .sort({ createdAt: -1 })
          .limit(200)
          .lean()
      : [];

  const contactsByIp = {};
  for (const c of contacts) {
    if (!c.ip) continue;
    if (!contactsByIp[c.ip]) contactsByIp[c.ip] = [];
    if (contactsByIp[c.ip].length < 5) contactsByIp[c.ip].push(c);
  }

  const byIp = byIpRaw.map((row) => {
    const matched = contactsByIp[row.ip] || [];
    const spanMs = new Date(row.lastSeen) - new Date(row.firstSeen);
    const spanDays = Math.max(1, Math.ceil(spanMs / (24 * 60 * 60 * 1000)) || 1);
    return {
      ...row,
      spanDays,
      fingerprint: {
        visitorKeys: (row.visitorKeys || []).filter(Boolean),
        browsers: (row.browsers || []).filter(Boolean),
        oses: (row.oses || []).filter(Boolean),
        devices: (row.devices || []).filter(Boolean),
        timezones: (row.timezones || []).filter(Boolean),
        languages: (row.languages || []).filter(Boolean),
        userAgents: (row.userAgents || []).filter(Boolean),
      },
      contacts: matched.map((c) => ({
        name: c.name,
        email: c.email,
        phone: c.phone,
        subject: c.subject,
        createdAt: c.createdAt,
      })),
    };
  });

  res.json({
    success: true,
    message: 'Visitor intelligence',
    data: {
      days,
      totals: {
        pageviews: totalPageviews,
        uniqueVisitors,
        uniqueIps: byIp.length,
        returningApprox: returningAgg[0]?.n || 0,
        clicks: clickCount,
        avgSessionMs: Math.round(durationAgg[0]?.avgMs || 0),
      },
      topPages: topPages.map((r) => ({ path: r._id, count: r.count })),
      topSources: topSources.map((r) => ({ source: r._id || 'direct', count: r.count })),
      devices: devices.map((r) => ({ device: r._id || 'Unknown', count: r.count })),
      browsers: browsers.map((r) => ({ browser: r._id || 'Unknown', count: r.count })),
      countries: countries.map((r) => ({ country: r._id, count: r.count })),
      recent,
      byIp,
      replayCount,
    },
  });
});
