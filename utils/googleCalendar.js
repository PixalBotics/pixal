const jwt = require('jsonwebtoken');
const {
  zonedTimeToUtc,
  addDays,
} = require('./bookingTime');

const SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.events',
  'openid',
  'email',
].join(' ');

function getCredentials(settings) {
  const clientId =
    settings?.google?.clientId || process.env.GOOGLE_CLIENT_ID || '';
  const clientSecret =
    settings?.google?.clientSecret || process.env.GOOGLE_CLIENT_SECRET || '';
  const redirectUri =
    process.env.GOOGLE_REDIRECT_URI ||
    `${(process.env.RENDER_EXTERNAL_URL || process.env.API_URL || 'https://pixal-fe5o.onrender.com').replace(/\/$/, '')}/api/booking/google/callback`;

  return { clientId, clientSecret, redirectUri };
}

function isGoogleConfigured(settings) {
  const { clientId, clientSecret } = getCredentials(settings);
  return Boolean(clientId && clientSecret);
}

function isGoogleConnected(settings) {
  return Boolean(
    settings?.google?.refreshToken &&
      settings?.google?.connected &&
      settings?.google?.syncEnabled !== false
  );
}

function buildAuthUrl(settings, adminId) {
  const { clientId, redirectUri } = getCredentials(settings);
  if (!clientId) throw new Error('Google Client ID not configured');

  const state = jwt.sign(
    { purpose: 'google_calendar_connect', adminId: String(adminId || '') },
    process.env.JWT_SECRET,
    { expiresIn: '15m' }
  );

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });

  return `https://accounts.google.com/o/oauth2/auth?${params.toString()}`;
}

async function exchangeCode(settings, code) {
  const { clientId, clientSecret, redirectUri } = getCredentials(settings);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }).toString(),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error_description || data.error || 'Token exchange failed');
  }
  return data;
}

async function refreshAccessToken(settings) {
  const { clientId, clientSecret } = getCredentials(settings);
  const refreshToken = settings.google?.refreshToken;
  if (!refreshToken) throw new Error('Google account not connected');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error_description || data.error || 'Token refresh failed');
  }
  return data;
}

async function getValidAccessToken(settings) {
  const expiresAt = settings.google?.tokenExpiresAt
    ? new Date(settings.google.tokenExpiresAt).getTime()
    : 0;
  const hasValid =
    settings.google?.accessToken && expiresAt > Date.now() + 60_000;

  if (hasValid) return settings.google.accessToken;

  const tokens = await refreshAccessToken(settings);
  settings.google = settings.google || {};
  settings.google.accessToken = tokens.access_token;
  settings.google.tokenExpiresAt = new Date(
    Date.now() + (tokens.expires_in || 3600) * 1000
  );
  if (tokens.refresh_token) {
    settings.google.refreshToken = tokens.refresh_token;
  }
  settings.markModified('google');
  await settings.save();
  return settings.google.accessToken;
}

async function googleFetch(settings, path, options = {}) {
  const accessToken = await getValidAccessToken(settings);
  const res = await fetch(`https://www.googleapis.com/calendar/v3${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(
      data?.error?.message || data?.error_description || `Google API ${res.status}`
    );
  }
  return data;
}

async function fetchUserEmail(settings, accessToken) {
  const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await res.json();
  if (!res.ok) return '';
  return data.email || '';
}

async function listCalendars(settings) {
  const data = await googleFetch(settings, '/users/me/calendarList?minAccessRole=writer');
  return (data.items || []).map((c) => ({
    id: c.id,
    summary: c.summary,
    primary: Boolean(c.primary),
    timeZone: c.timeZone,
  }));
}

async function getBusyTimes(settings, dateStr) {
  if (!isGoogleConnected(settings) || settings.google?.blockBusySlots === false) {
    return [];
  }
  const timeMin = zonedTimeToUtc(dateStr, '00:00', settings.timezone).toISOString();
  const timeMax = zonedTimeToUtc(addDays(dateStr, 1), '00:00', settings.timezone).toISOString();

  try {
    const data = await googleFetch(settings, '/freeBusy', {
      method: 'POST',
      body: JSON.stringify({
        timeMin,
        timeMax,
        timeZone: settings.timezone,
        items: [{ id: settings.google.calendarId || 'primary' }],
      }),
    });
    const calKey = settings.google.calendarId || 'primary';
    const busy = data.calendars?.[calKey]?.busy || [];
    return busy.map((b) => ({
      startAt: new Date(b.start),
      endAt: new Date(b.end),
    }));
  } catch (err) {
    console.error('Google freeBusy failed:', err.message);
    return [];
  }
}

async function upsertEvent(settings, booking) {
  if (!isGoogleConnected(settings)) return null;

  const calendarId = encodeURIComponent(settings.google.calendarId || 'primary');
  const createMeet = settings.google?.createMeetLinks !== false;
  const body = {
    summary: `${booking.meetingTypeTitle} — ${booking.name}`,
    description: [
      `Guest: ${booking.name} <${booking.email}>`,
      booking.phone ? `Phone: ${booking.phone}` : '',
      booking.notes ? `Notes: ${booking.notes}` : '',
      booking.manageToken
        ? `Manage: ${(process.env.APP_URL || 'https://www.pixalbotic.com').replace(/\/$/, '')}/booking/manage/${booking.manageToken}`
        : '',
    ]
      .filter(Boolean)
      .join('\n'),
    start: {
      dateTime: new Date(booking.startAt).toISOString(),
      timeZone: booking.timezone || settings.timezone,
    },
    end: {
      dateTime: new Date(booking.endAt).toISOString(),
      timeZone: booking.timezone || settings.timezone,
    },
    attendees: [{ email: booking.email, displayName: booking.name }],
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'email', minutes: 60 },
        { method: 'popup', minutes: 15 },
      ],
    },
  };

  if (createMeet && !settings.meetingLink) {
    body.conferenceData = {
      createRequest: {
        requestId: `pixal-${String(booking._id)}-${Date.now()}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
  } else if (booking.meetingLink) {
    body.location = booking.meetingLink;
  }

  const qs = createMeet && !settings.meetingLink ? '?conferenceDataVersion=1' : '';

  let event;
  if (booking.googleEventId) {
    try {
      event = await googleFetch(
        settings,
        `/calendars/${calendarId}/events/${encodeURIComponent(booking.googleEventId)}${qs}`,
        { method: 'PATCH', body: JSON.stringify(body) }
      );
    } catch (err) {
      console.error('Google event update failed, creating new:', err.message);
      event = await googleFetch(settings, `/calendars/${calendarId}/events${qs}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    }
  } else {
    event = await googleFetch(settings, `/calendars/${calendarId}/events${qs}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  const meetLink =
    event.hangoutLink ||
    event.conferenceData?.entryPoints?.find((e) => e.entryPointType === 'video')
      ?.uri ||
    '';

  return {
    eventId: event.id,
    htmlLink: event.htmlLink || '',
    meetLink,
  };
}

async function deleteEvent(settings, booking) {
  if (!isGoogleConnected(settings) || !booking.googleEventId) return;
  const calendarId = encodeURIComponent(settings.google.calendarId || 'primary');
  try {
    await googleFetch(
      settings,
      `/calendars/${calendarId}/events/${encodeURIComponent(booking.googleEventId)}`,
      { method: 'DELETE' }
    );
  } catch (err) {
    console.error('Google event delete failed:', err.message);
  }
}

function sanitizeGoogleForAdmin(settings) {
  const g = settings.google || {};
  return {
    configured: isGoogleConfigured(settings),
    connected: Boolean(g.connected && g.refreshToken),
    email: g.email || '',
    calendarId: g.calendarId || 'primary',
    calendarName: g.calendarName || '',
    syncEnabled: g.syncEnabled !== false,
    createMeetLinks: g.createMeetLinks !== false,
    blockBusySlots: g.blockBusySlots !== false,
    clientId: g.clientId || '',
    hasClientId: Boolean(g.clientId || process.env.GOOGLE_CLIENT_ID),
    hasClientSecret: Boolean(g.clientSecret || process.env.GOOGLE_CLIENT_SECRET),
  };
}

module.exports = {
  buildAuthUrl,
  exchangeCode,
  fetchUserEmail,
  listCalendars,
  getBusyTimes,
  upsertEvent,
  deleteEvent,
  isGoogleConfigured,
  isGoogleConnected,
  sanitizeGoogleForAdmin,
  getCredentials,
};
