const mongoose = require('mongoose');

const visitorEventSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['pageview', 'heartbeat', 'click', 'unload'],
      default: 'pageview',
      index: true,
    },
    visitorKey: { type: String, required: true, index: true },
    sessionId: { type: String, index: true },
    ip: { type: String, index: true },
    path: { type: String, maxlength: 500 },
    referrer: { type: String, maxlength: 500 },
    referrerSource: { type: String, maxlength: 100 },
    browser: String,
    os: String,
    device: { type: String, enum: ['mobile', 'desktop', 'Unknown'], default: 'Unknown' },
    country: String,
    city: String,
    timezone: String,
    language: String,
    durationMs: { type: Number, default: 0 },
    clickTarget: { type: String, maxlength: 200 },
    userAgent: { type: String, maxlength: 500 },
  },
  { timestamps: true }
);

visitorEventSchema.index({ createdAt: -1 });
visitorEventSchema.index({ path: 1, createdAt: -1 });

module.exports = mongoose.model('VisitorEvent', visitorEventSchema);
