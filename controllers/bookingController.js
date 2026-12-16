const jwt = require('jsonwebtoken');
const Booking = require('../models/Booking');
const BookingSettings = require('../models/BookingSettings');
const catchAsyncError = require('../middleware/catchAsyncError');
const ErrorHandler = require('../utils/ErrorHandler');
const sendEmail = require('../utils/sendEmail');
const {
  bookingConfirmationEmail,
  bookingNotificationEmail,
} = require('../utils/emailTemplates');
const { paginate } = require('../utils/pagination');
const {
  formatDateInZone,
  addDays,
  generateSlotsForDay,
  zonedTimeToUtc,
} = require('../utils/bookingTime');
const {
  autoMeetingLink,
  buildIcs,
} = require('../utils/bookingExtras');
const {
  buildAuthUrl,
  exchangeCode,
  fetchUserEmail,
  listCalendars,
  getBusyTimes,
  upsertEvent,
  deleteEvent,
  sanitizeGoogleForAdmin,
  isGoogleConfigured,
} = require('../utils/googleCalendar');

async function getOrCreateSettings() {
  let settings = await BookingSettings.findOne({ key: 'default' });
  if (!settings) {
    settings = await BookingSettings.create({});
  }
  return settings;
}

function publicSettings(settings) {
  return {
    timezone: settings.timezone,
    daysAhead: settings.daysAhead,
    bufferMinutes: settings.bufferMinutes,
    locationNote: settings.locationNote,
    week: settings.week,
    meetingTypes: settings.meetingTypes,
  };
}

function adminSettingsPayload(settings) {
  const plain = settings.toObject ? settings.toObject() : { ...settings };
  delete plain.google?.refreshToken;
  delete plain.google?.accessToken;
  delete plain.google?.clientSecret;
  plain.google = sanitizeGoogleForAdmin(settings);
  return plain;
}

async function assertSlotAvailable({
  start,
  meetingType,
  settings,
  ignoreBookingId,
}) {
  if (Number.isNaN(start.getTime())) {
    throw new ErrorHandler('Invalid start time', 400);
  }
  if (start <= new Date()) {
    throw new ErrorHandler('Cannot book a time in the past', 400);
  }

  const dateStr = formatDateInZone(start, settings.timezone);
  const todayStr = formatDateInZone(new Date(), settings.timezone);
  const maxStr = addDays(todayStr, settings.daysAhead);
  if (dateStr < todayStr || dateStr > maxStr) {
    throw new ErrorHandler('Date is outside the bookable range', 400);
  }

  const dayStart = zonedTimeToUtc(dateStr, '00:00', settings.timezone);
  const dayEnd = zonedTimeToUtc(addDays(dateStr, 1), '00:00', settings.timezone);
  const query = {
    status: { $in: ['pending', 'confirmed'] },
    startAt: { $lt: dayEnd },
    endAt: { $gt: dayStart },
  };
  if (ignoreBookingId) query._id = { $ne: ignoreBookingId };

  const existingBookings = await Booking.find(query).select('startAt endAt');
  const googleBusy = await getBusyTimes(settings, dateStr);

  const slots = generateSlotsForDay({
    dateStr,
    settings,
    durationMinutes: meetingType.durationMinutes,
    existingBookings: [...existingBookings, ...googleBusy],
  });

  const ok = slots.some((s) => new Date(s.startAt).getTime() === start.getTime());
  if (!ok) {
    throw new ErrorHandler('Selected time slot is not available', 409);
  }

  return {
    end: new Date(start.getTime() + meetingType.durationMinutes * 60 * 1000),
    dateStr,
  };
}

async function syncBookingToGoogle(booking, settings) {
  try {
    const result = await upsertEvent(settings, booking);
    if (!result) return booking;

    let dirty = false;
    if (result.eventId && booking.googleEventId !== result.eventId) {
      booking.googleEventId = result.eventId;
      dirty = true;
    }
    if (
      result.meetLink &&
      !settings.meetingLink &&
      settings.google?.createMeetLinks !== false &&
      booking.meetingLink !== result.meetLink
    ) {
      booking.meetingLink = result.meetLink;
      dirty = true;
    }
    if (dirty) await booking.save();
  } catch (err) {
    console.error('Google Calendar sync failed:', err.message);
  }
  return booking;
}

async function notifyGuest(booking, settings, { subjectPrefix = 'Meeting confirmed' } = {}) {
  const dateStr = formatDateInZone(booking.startAt, booking.timezone || settings.timezone);
  const ics = buildIcs(booking, settings);
  try {
    await sendEmail({
      to: booking.email,
      subject: `${subjectPrefix} — ${settings.timezone} ${dateStr}`,
      html: bookingConfirmationEmail(booking, settings),
      attachments: [
        {
          filename: 'invite.ics',
          content: Buffer.from(ics, 'utf8'),
          contentType: 'text/calendar; charset=utf-8; method=REQUEST',
        },
      ],
    });
  } catch (err) {
    console.error('Failed to send booking confirmation:', err.message);
  }
}

async function notifyAdmin(booking, settings) {
  const adminEmail =
    process.env.ADMIN_EMAIL ||
    process.env.EMAIL_USER ||
    process.env.SENDGRID_FROM ||
    'info@pixalbotics.com';
  try {
    await sendEmail({
      to: adminEmail,
      subject: `New meeting booked: ${booking.name}`,
      html: bookingNotificationEmail(booking, settings),
    });
  } catch (err) {
    console.error('Failed to send booking admin notification:', err.message);
  }
}

// GET /api/booking/settings — public
exports.getPublicSettings = catchAsyncError(async (req, res) => {
  const settings = await getOrCreateSettings();
  res.status(200).json({
    success: true,
    message: 'Booking settings fetched successfully',
    data: { settings: publicSettings(settings) },
  });
});

// GET /api/booking/slots?date=YYYY-MM-DD&type=30min — public
exports.getAvailableSlots = catchAsyncError(async (req, res, next) => {
  const { date, type } = req.query;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return next(new ErrorHandler('Valid date (YYYY-MM-DD) is required', 400));
  }

  const settings = await getOrCreateSettings();
  const meetingType =
    settings.meetingTypes.find((t) => t.id === type) || settings.meetingTypes[0];
  if (!meetingType) {
    return next(new ErrorHandler('No meeting types configured', 400));
  }

  const todayStr = formatDateInZone(new Date(), settings.timezone);
  const maxStr = addDays(todayStr, settings.daysAhead);
  if (date < todayStr || date > maxStr) {
    return next(new ErrorHandler('Date is outside the bookable range', 400));
  }

  const dayStart = zonedTimeToUtc(date, '00:00', settings.timezone);
  const dayEnd = zonedTimeToUtc(addDays(date, 1), '00:00', settings.timezone);

  const existingBookings = await Booking.find({
    status: { $in: ['pending', 'confirmed'] },
    startAt: { $lt: dayEnd },
    endAt: { $gt: dayStart },
  }).select('startAt endAt');

  const googleBusy = await getBusyTimes(settings, date);
  const busy = [...existingBookings, ...googleBusy];

  const slots = generateSlotsForDay({
    dateStr: date,
    settings,
    durationMinutes: meetingType.durationMinutes,
    existingBookings: busy,
  });

  res.status(200).json({
    success: true,
    message: 'Available slots fetched successfully',
    data: {
      date,
      timezone: settings.timezone,
      meetingType,
      slots,
    },
  });
});

// POST /api/booking — public create
exports.createBooking = catchAsyncError(async (req, res, next) => {
  const { name, email, phone, notes, meetingTypeId, startAt } = req.body;
  if (!name || !email || !startAt) {
    return next(new ErrorHandler('Name, email and start time are required', 400));
  }

  const settings = await getOrCreateSettings();
  const meetingType =
    settings.meetingTypes.find((t) => t.id === meetingTypeId) ||
    settings.meetingTypes[0];
  if (!meetingType) {
    return next(new ErrorHandler('No meeting types configured', 400));
  }

  const start = new Date(startAt);
  let end;
  try {
    ({ end } = await assertSlotAvailable({ start, meetingType, settings }));
  } catch (err) {
    return next(err);
  }

  const booking = await Booking.create({
    name: name.trim(),
    email: email.trim().toLowerCase(),
    phone: phone?.trim(),
    notes: notes?.trim(),
    meetingTypeId: meetingType.id,
    meetingTypeTitle: meetingType.title,
    durationMinutes: meetingType.durationMinutes,
    startAt: start,
    endAt: end,
    timezone: settings.timezone,
    meetingLink: settings.meetingLink || '',
    status: 'pending',
  });

  await notifyAdmin(booking, settings);

  res.status(201).json({
    success: true,
    message: 'Request received. You will get a confirmation email once approved.',
    data: { booking },
  });
});

// GET /api/booking/manage/:token — guest view
exports.getBookingByToken = catchAsyncError(async (req, res, next) => {
  const booking = await Booking.findOne({ manageToken: req.params.token }).lean();
  if (!booking) return next(new ErrorHandler('Booking not found', 404));

  const settings = await getOrCreateSettings();
  res.status(200).json({
    success: true,
    message: 'Booking fetched successfully',
    data: {
      booking: {
        _id: booking._id,
        name: booking.name,
        email: booking.email,
        phone: booking.phone,
        notes: booking.notes,
        meetingTypeId: booking.meetingTypeId,
        meetingTypeTitle: booking.meetingTypeTitle,
        durationMinutes: booking.durationMinutes,
        startAt: booking.startAt,
        endAt: booking.endAt,
        timezone: booking.timezone,
        status: booking.status,
        meetingLink: booking.meetingLink,
      },
      settings: publicSettings(settings),
    },
  });
});

// POST /api/booking/manage/:token/cancel — guest cancel
exports.cancelByToken = catchAsyncError(async (req, res, next) => {
  const booking = await Booking.findOne({ manageToken: req.params.token });
  if (!booking) return next(new ErrorHandler('Booking not found', 404));
  if (booking.status === 'cancelled') {
    return next(new ErrorHandler('Booking already cancelled', 400));
  }

  const settings = await getOrCreateSettings();
  booking.status = 'cancelled';
  await booking.save();
  await deleteEvent(settings, booking);

  res.status(200).json({
    success: true,
    message: 'Booking cancelled successfully',
    data: { booking },
  });
});

// POST /api/booking/manage/:token/reschedule — guest reschedule
exports.rescheduleByToken = catchAsyncError(async (req, res, next) => {
  const { startAt, meetingTypeId } = req.body;
  if (!startAt) return next(new ErrorHandler('Start time is required', 400));

  const booking = await Booking.findOne({ manageToken: req.params.token });
  if (!booking) return next(new ErrorHandler('Booking not found', 404));
  if (booking.status === 'cancelled') {
    return next(new ErrorHandler('Cancelled bookings cannot be rescheduled', 400));
  }

  const settings = await getOrCreateSettings();
  const meetingType =
    settings.meetingTypes.find((t) => t.id === (meetingTypeId || booking.meetingTypeId)) ||
    settings.meetingTypes.find((t) => t.id === booking.meetingTypeId) ||
    settings.meetingTypes[0];
  if (!meetingType) {
    return next(new ErrorHandler('No meeting types configured', 400));
  }

  const start = new Date(startAt);
  let end;
  try {
    ({ end } = await assertSlotAvailable({
      start,
      meetingType,
      settings,
      ignoreBookingId: booking._id,
    }));
  } catch (err) {
    return next(err);
  }

  booking.startAt = start;
  booking.endAt = end;
  booking.meetingTypeId = meetingType.id;
  booking.meetingTypeTitle = meetingType.title;
  booking.durationMinutes = meetingType.durationMinutes;
  booking.timezone = settings.timezone;
  if (settings.meetingLink) {
    booking.meetingLink = settings.meetingLink;
  }
  await booking.save();

  if (booking.status === 'confirmed') {
    await syncBookingToGoogle(booking, settings);
    if (!booking.meetingLink) {
      booking.meetingLink = autoMeetingLink(booking._id);
      await booking.save();
    }
    await notifyGuest(booking, settings, { subjectPrefix: 'Meeting rescheduled' });
  }

  res.status(200).json({
    success: true,
    message: 'Meeting rescheduled successfully',
    data: { booking },
  });
});

// GET /api/booking — admin list
exports.getBookings = catchAsyncError(async (req, res) => {
  const result = await paginate(Booking, req, ['name', 'email', 'meetingTypeTitle', 'notes']);
  res.status(200).json({
    success: true,
    message: 'Bookings fetched successfully',
    data: { bookings: result.data },
    pagination: result.pagination,
  });
});

// PUT /api/booking/:id/confirm — admin
exports.confirmBooking = catchAsyncError(async (req, res, next) => {
  const booking = await Booking.findById(req.params.id);
  if (!booking) return next(new ErrorHandler('Booking not found', 404));
  if (booking.status === 'cancelled') {
    return next(new ErrorHandler('Cancelled bookings cannot be confirmed', 400));
  }
  if (booking.status === 'confirmed') {
    return next(new ErrorHandler('Booking is already confirmed', 400));
  }

  const settings = await getOrCreateSettings();
  booking.status = 'confirmed';
  await booking.save();

  await syncBookingToGoogle(booking, settings);
  if (!booking.meetingLink) {
    booking.meetingLink = autoMeetingLink(booking._id);
    await booking.save();
  }

  await notifyGuest(booking, settings);

  res.status(200).json({
    success: true,
    message: 'Booking confirmed. Confirmation email sent.',
    data: { booking },
  });
});

// PUT /api/booking/:id/cancel — admin
exports.cancelBooking = catchAsyncError(async (req, res, next) => {
  const booking = await Booking.findById(req.params.id);
  if (!booking) return next(new ErrorHandler('Booking not found', 404));

  const settings = await getOrCreateSettings();
  booking.status = 'cancelled';
  await booking.save();
  await deleteEvent(settings, booking);

  res.status(200).json({
    success: true,
    message: 'Booking cancelled successfully',
    data: { booking },
  });
});

// DELETE /api/booking/:id — admin
exports.deleteBooking = catchAsyncError(async (req, res, next) => {
  const booking = await Booking.findById(req.params.id);
  if (!booking) return next(new ErrorHandler('Booking not found', 404));

  const settings = await getOrCreateSettings();
  await deleteEvent(settings, booking);
  await booking.deleteOne();

  res.status(200).json({
    success: true,
    message: 'Booking deleted successfully',
  });
});

// GET /api/booking/admin/settings — admin
exports.getAdminSettings = catchAsyncError(async (req, res) => {
  const settings = await getOrCreateSettings();
  res.status(200).json({
    success: true,
    message: 'Booking settings fetched successfully',
    data: { settings: adminSettingsPayload(settings) },
  });
});

// PUT /api/booking/admin/settings — admin
exports.updateAdminSettings = catchAsyncError(async (req, res) => {
  const settings = await getOrCreateSettings();
  const allowed = [
    'timezone',
    'daysAhead',
    'bufferMinutes',
    'meetingLink',
    'locationNote',
    'week',
    'meetingTypes',
  ];
  for (const key of allowed) {
    if (req.body[key] !== undefined) settings[key] = req.body[key];
  }

  if (req.body.google && typeof req.body.google === 'object') {
    settings.google = settings.google || {};
    const g = req.body.google;
    if (g.clientId !== undefined) settings.google.clientId = String(g.clientId).trim();
    if (g.clientSecret !== undefined && g.clientSecret !== '') {
      settings.google.clientSecret = String(g.clientSecret).trim();
    }
    if (g.calendarId !== undefined) {
      settings.google.calendarId = String(g.calendarId).trim() || 'primary';
    }
    if (g.calendarName !== undefined) {
      settings.google.calendarName = String(g.calendarName).trim();
    }
    if (g.syncEnabled !== undefined) settings.google.syncEnabled = Boolean(g.syncEnabled);
    if (g.createMeetLinks !== undefined) {
      settings.google.createMeetLinks = Boolean(g.createMeetLinks);
    }
    if (g.blockBusySlots !== undefined) {
      settings.google.blockBusySlots = Boolean(g.blockBusySlots);
    }
    settings.markModified('google');
  }

  settings.updatedAt = new Date();
  await settings.save();
  res.status(200).json({
    success: true,
    message: 'Booking settings updated successfully',
    data: { settings: adminSettingsPayload(settings) },
  });
});

// GET /api/booking/admin/google/auth-url
exports.getGoogleAuthUrl = catchAsyncError(async (req, res, next) => {
  const settings = await getOrCreateSettings();
  if (!isGoogleConfigured(settings)) {
    return next(
      new ErrorHandler(
        'Add Google Client ID and Client Secret in meeting settings (or server env) first',
        400
      )
    );
  }
  const url = buildAuthUrl(settings, req.user?.id);
  res.status(200).json({
    success: true,
    message: 'Google auth URL generated',
    data: { url },
  });
});

// GET /api/booking/google/callback — OAuth redirect (public, state-protected)
exports.googleOAuthCallback = catchAsyncError(async (req, res) => {
  const frontend =
    (process.env.APP_URL || 'https://www.pixalbotic.com').replace(/\/$/, '') +
    '/admin/bookings?tab=settings';
  const { code, state, error } = req.query;

  if (error || !code || !state) {
    return res.redirect(`${frontend}&google=error`);
  }

  try {
    jwt.verify(String(state), process.env.JWT_SECRET);
  } catch {
    return res.redirect(`${frontend}&google=invalid_state`);
  }

  const settings = await getOrCreateSettings();
  try {
    const tokens = await exchangeCode(settings, String(code));
    const email = await fetchUserEmail(settings, tokens.access_token);

    settings.google = settings.google || {};
    settings.google.connected = true;
    settings.google.email = email;
    settings.google.refreshToken =
      tokens.refresh_token || settings.google.refreshToken;
    settings.google.accessToken = tokens.access_token;
    settings.google.tokenExpiresAt = new Date(
      Date.now() + (tokens.expires_in || 3600) * 1000
    );
    if (!settings.google.calendarId) settings.google.calendarId = 'primary';
    settings.google.syncEnabled = true;
    settings.markModified('google');
    await settings.save();

    return res.redirect(`${frontend}&google=connected`);
  } catch (err) {
    console.error('Google OAuth callback failed:', err.message);
    return res.redirect(`${frontend}&google=error`);
  }
});

// GET /api/booking/admin/google/calendars
exports.getGoogleCalendars = catchAsyncError(async (req, res, next) => {
  const settings = await getOrCreateSettings();
  if (!settings.google?.refreshToken) {
    return next(new ErrorHandler('Connect a Google account first', 400));
  }
  const calendars = await listCalendars(settings);
  res.status(200).json({
    success: true,
    message: 'Calendars fetched',
    data: { calendars },
  });
});

// POST /api/booking/admin/google/disconnect
exports.disconnectGoogle = catchAsyncError(async (req, res) => {
  const settings = await getOrCreateSettings();
  settings.google = settings.google || {};
  settings.google.connected = false;
  settings.google.email = '';
  settings.google.refreshToken = '';
  settings.google.accessToken = '';
  settings.google.tokenExpiresAt = undefined;
  settings.google.calendarId = 'primary';
  settings.google.calendarName = '';
  settings.markModified('google');
  await settings.save();

  res.status(200).json({
    success: true,
    message: 'Google account disconnected',
    data: { settings: adminSettingsPayload(settings) },
  });
});
