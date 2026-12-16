const mongoose = require('mongoose');
const crypto = require('crypto');

const bookingSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Name is required'],
    trim: true,
    minlength: [2, 'Name must be at least 2 characters'],
    maxlength: [100, 'Name cannot exceed 100 characters'],
  },
  email: {
    type: String,
    required: [true, 'Email is required'],
    trim: true,
    lowercase: true,
    match: [/^[\w-.]+@([\w-]+\.)+[\w-]{2,}$/, 'Please provide a valid email'],
  },
  phone: {
    type: String,
    trim: true,
    maxlength: [20, 'Phone number too long'],
  },
  notes: {
    type: String,
    trim: true,
    maxlength: [1000, 'Notes too long'],
  },
  meetingTypeId: { type: String, required: true, trim: true },
  meetingTypeTitle: { type: String, required: true, trim: true },
  durationMinutes: { type: Number, required: true, min: 15, max: 180 },
  startAt: { type: Date, required: true, index: true },
  endAt: { type: Date, required: true },
  timezone: { type: String, required: true },
  status: {
    type: String,
    enum: ['pending', 'confirmed', 'cancelled'],
    default: 'pending',
    index: true,
  },
  meetingLink: { type: String, trim: true, maxlength: 500, default: '' },
  googleEventId: { type: String, trim: true, default: '' },
  /** Guest cancel/reschedule portal token */
  manageToken: {
    type: String,
    unique: true,
    index: true,
    default: () => crypto.randomBytes(24).toString('hex'),
  },
  createdAt: { type: Date, default: Date.now },
});

bookingSchema.index({ startAt: 1, endAt: 1, status: 1 });

module.exports = mongoose.model('Booking', bookingSchema);
