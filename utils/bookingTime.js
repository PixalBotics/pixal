const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function getZonedParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    weekday: 'short',
  }).formatToParts(date);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }

  let hour = parseInt(map.hour, 10);
  // en-US hour12:false can still return 24 for midnight in some engines
  if (hour === 24) hour = 0;

  return {
    year: parseInt(map.year, 10),
    month: parseInt(map.month, 10),
    day: parseInt(map.day, 10),
    hour,
    minute: parseInt(map.minute, 10),
    second: parseInt(map.second, 10),
    weekday: String(map.weekday || '').toLowerCase().slice(0, 3),
  };
}

function zonedTimeToUtc(dateStr, timeStr, timeZone) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  let utc = Date.UTC(y, m - 1, d, hh, mm, 0);

  for (let i = 0; i < 3; i += 1) {
    const parts = getZonedParts(new Date(utc), timeZone);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0);
    const desired = Date.UTC(y, m - 1, d, hh, mm, 0);
    utc += desired - asUtc;
  }

  return new Date(utc);
}

function formatDateInZone(date, timeZone) {
  const p = getZonedParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function formatTimeInZone(date, timeZone) {
  const p = getZonedParts(date, timeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function weekdayKeyForDate(dateStr, timeZone) {
  const noon = zonedTimeToUtc(dateStr, '12:00', timeZone);
  const wd = getZonedParts(noon, timeZone).weekday;
  const map = { sun: 'sun', mon: 'mon', tue: 'tue', wed: 'wed', thu: 'thu', fri: 'fri', sat: 'sat' };
  return map[wd] || WEEKDAY_KEYS[noon.getUTCDay()];
}

function parseHm(hm) {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
}

function minutesToHm(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function overlaps(aStart, aEnd, bStart, bEnd, bufferMinutes = 0) {
  const buf = bufferMinutes * 60 * 1000;
  return aStart.getTime() < bEnd.getTime() + buf && aEnd.getTime() + buf > bStart.getTime();
}

function generateSlotsForDay({ dateStr, settings, durationMinutes, existingBookings, now = new Date() }) {
  const weekKey = weekdayKeyForDate(dateStr, settings.timezone);
  const day = settings.week?.[weekKey];
  if (!day || !day.enabled) return [];

  const startMin = parseHm(day.start || '09:00');
  const endMin = parseHm(day.end || '17:00');
  if (endMin - startMin < durationMinutes) return [];

  const slots = [];
  for (let t = startMin; t + durationMinutes <= endMin; t += durationMinutes) {
    const startAt = zonedTimeToUtc(dateStr, minutesToHm(t), settings.timezone);
    const endAt = new Date(startAt.getTime() + durationMinutes * 60 * 1000);
    if (startAt <= now) continue;

    const taken = existingBookings.some((b) =>
      overlaps(startAt, endAt, b.startAt, b.endAt, settings.bufferMinutes || 0)
    );
    if (taken) continue;

    slots.push({
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      label: formatTimeInZone(startAt, settings.timezone),
    });
  }
  return slots;
}

module.exports = {
  WEEKDAY_KEYS,
  getZonedParts,
  zonedTimeToUtc,
  formatDateInZone,
  formatTimeInZone,
  addDays,
  weekdayKeyForDate,
  overlaps,
  generateSlotsForDay,
};
