const { formatDateInZone, formatTimeInZone } = require('./bookingTime');

/** Public website base (not the API host). Trailing slash stripped. */
function siteUrl() {
  const raw = String(
    process.env.FRONTEND_URL ||
      process.env.CLIENT_URL ||
      process.env.APP_URL ||
      'https://www.pixalbotics.com'
  )
    .trim()
    .replace(/\/+$/, '');

  try {
    const host = new URL(raw).hostname.toLowerCase();
    // shortcut: manage/admin pages are on the site, not API/backend hosts
    // when to upgrade: set FRONTEND_URL on Render to the live website
    if (host.startsWith('backend.') || host.endsWith('.onrender.com')) {
      return 'https://www.pixalbotics.com';
    }
  } catch {
    return 'https://www.pixalbotics.com';
  }

  return raw || 'https://www.pixalbotics.com';
}

function manageUrl(booking) {
  return `${siteUrl()}/booking/manage/${booking.manageToken}`;
}

/** Unique free Jitsi room — no third-party API / fees */
function autoMeetingLink(bookingId) {
  return `https://meet.jit.si/pixalbotics-${String(bookingId)}`;
}

function icsDate(d) {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/** Google Calendar / Outlook / Apple calendar invite (no Google API) */
function buildIcs(booking, settings) {
  const tz = booking.timezone || settings.timezone;
  const whenLocal = `${formatDateInZone(booking.startAt, tz)} ${formatTimeInZone(booking.startAt, tz)}`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-:Pixal Botics:Booking:EN',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:booking-${booking._id}@pixalbotic.com`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(new Date(booking.startAt))}`,
    `DTEND:${icsDate(new Date(booking.endAt))}`,
    `SUMMARY:${escapeIcs(booking.meetingTypeTitle || 'Meeting with Pixal Botics')}`,
    `DESCRIPTION:${escapeIcs(
      [
        `With: ${booking.name}`,
        `Timezone: ${tz}`,
        `Local time: ${whenLocal}`,
        booking.meetingLink ? `Join: ${booking.meetingLink}` : '',
        `Manage: ${manageUrl(booking)}`,
      ]
        .filter(Boolean)
        .join('\\n')
    )}`,
    booking.meetingLink ? `URL:${booking.meetingLink}` : null,
    `LOCATION:${escapeIcs(booking.meetingLink || settings.locationNote || 'Online')}`,
    `ORGANIZER;CN=Pixal Botics:MAILTO:${process.env.ADMIN_EMAIL || process.env.EMAIL_USER || 'info@pixalbotic.com'}`,
    `ATTENDEE;CN=${escapeIcs(booking.name)};RSVP=TRUE:MAILTO:${booking.email}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter((l) => l != null);

  return lines.join('\r\n');
}

function escapeIcs(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

module.exports = {
  siteUrl,
  manageUrl,
  autoMeetingLink,
  buildIcs,
};
