/**
 * Assert-based self-check for booking slot math (no DB).
 * Run: node scripts/selfcheck-booking.js
 */
const {
  zonedTimeToUtc,
  formatDateInZone,
  formatTimeInZone,
  generateSlotsForDay,
  overlaps,
  addDays,
} = require('../utils/bookingTime');

const failures = [];

function assert(cond, msg) {
  if (!cond) failures.push(msg);
}

// Round-trip: wall time in Karachi → UTC → format back
{
  const utc = zonedTimeToUtc('2026-06-15', '10:00', 'Asia/Karachi');
  assert(formatTimeInZone(utc, 'Asia/Karachi') === '10:00', 'Karachi 10:00 round-trip failed');
  assert(formatDateInZone(utc, 'Asia/Karachi') === '2026-06-15', 'Karachi date round-trip failed');
}

// Overlap with buffer
{
  const a0 = new Date('2026-06-15T05:00:00.000Z');
  const a1 = new Date('2026-06-15T05:30:00.000Z');
  const b0 = new Date('2026-06-15T05:30:00.000Z');
  const b1 = new Date('2026-06-15T06:00:00.000Z');
  assert(!overlaps(a0, a1, b0, b1, 0), 'adjacent slots should not overlap without buffer');
  assert(overlaps(a0, a1, b0, b1, 5), 'adjacent slots should overlap with 5m buffer');
}

// Slot generation skips past + booked
{
  const settings = {
    timezone: 'UTC',
    bufferMinutes: 0,
    week: {
      mon: { enabled: true, start: '09:00', end: '11:00' },
      tue: { enabled: false },
      wed: { enabled: false },
      thu: { enabled: false },
      fri: { enabled: false },
      sat: { enabled: false },
      sun: { enabled: false },
    },
  };
  // 2026-06-15 is a Monday
  const bookedStart = zonedTimeToUtc('2026-06-15', '09:00', 'UTC');
  const bookedEnd = new Date(bookedStart.getTime() + 30 * 60 * 1000);
  const slots = generateSlotsForDay({
    dateStr: '2026-06-15',
    settings,
    durationMinutes: 30,
    existingBookings: [{ startAt: bookedStart, endAt: bookedEnd }],
    now: new Date('2026-06-14T00:00:00.000Z'),
  });
  assert(slots.length === 3, `expected 3 free slots (09:30,10:00,10:30), got ${slots.length}`);
  assert(slots[0].label === '09:30', `first free slot should be 09:30, got ${slots[0]?.label}`);
}

assert(addDays('2026-12-31', 1) === '2027-01-01', 'year rollover addDays failed');

if (failures.length) {
  console.error('selfcheck-booking FAILED:');
  failures.forEach((f) => console.error(' -', f));
  process.exit(1);
}

console.log('selfcheck-booking OK');
