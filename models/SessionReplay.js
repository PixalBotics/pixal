const mongoose = require('mongoose');

const sessionReplaySchema = new mongoose.Schema(
  {
    sessionId: { type: String, required: true, unique: true, index: true },
    visitorKey: { type: String, index: true },
    ip: String,
    country: String,
    city: String,
    browser: String,
    os: String,
    device: String,
    startPath: String,
    lastPath: String,
    eventCount: { type: Number, default: 0 },
    /** rrweb events — capped on write */
    events: { type: [mongoose.Schema.Types.Mixed], default: [] },
    startedAt: { type: Date, default: Date.now },
    lastEventAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

sessionReplaySchema.index({ lastEventAt: -1 });

module.exports = mongoose.model('SessionReplay', sessionReplaySchema);
