const mongoose = require('mongoose');

const dayHoursSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: true },
    start: { type: String, default: '09:00' }, // HH:mm
    end: { type: String, default: '17:00' },
  },
  { _id: false }
);

const meetingTypeSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    durationMinutes: { type: Number, required: true, min: 15, max: 180 },
    description: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { _id: false }
);

const bookingSettingsSchema = new mongoose.Schema({
  key: { type: String, unique: true, default: 'default' },
  timezone: { type: String, default: 'Asia/Karachi', trim: true },
  daysAhead: { type: Number, default: 14, min: 1, max: 90 },
  bufferMinutes: { type: Number, default: 0, min: 0, max: 60 },
  meetingLink: { type: String, trim: true, maxlength: 500, default: '' },
  locationNote: {
    type: String,
    trim: true,
    maxlength: 200,
    default: 'Online meeting — link sent after booking',
  },
  week: {
    mon: { type: dayHoursSchema, default: () => ({}) },
    tue: { type: dayHoursSchema, default: () => ({}) },
    wed: { type: dayHoursSchema, default: () => ({}) },
    thu: { type: dayHoursSchema, default: () => ({}) },
    fri: { type: dayHoursSchema, default: () => ({}) },
    sat: { type: dayHoursSchema, default: () => ({ enabled: false, start: '10:00', end: '14:00' }) },
    sun: { type: dayHoursSchema, default: () => ({ enabled: false, start: '10:00', end: '14:00' }) },
  },
  meetingTypes: {
    type: [meetingTypeSchema],
    default: () => [
      {
        id: '30min',
        title: '30-min consultation',
        durationMinutes: 30,
        description: 'Free call to discuss your project.',
      },
    ],
  },
  google: {
    clientId: { type: String, trim: true, default: '' },
    clientSecret: { type: String, trim: true, default: '' },
    connected: { type: Boolean, default: false },
    email: { type: String, trim: true, default: '' },
    refreshToken: { type: String, default: '' },
    accessToken: { type: String, default: '' },
    tokenExpiresAt: { type: Date },
    calendarId: { type: String, trim: true, default: 'primary' },
    calendarName: { type: String, trim: true, default: '' },
    syncEnabled: { type: Boolean, default: true },
    createMeetLinks: { type: Boolean, default: true },
    blockBusySlots: { type: Boolean, default: true },
  },
  updatedAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('BookingSettings', bookingSettingsSchema);
