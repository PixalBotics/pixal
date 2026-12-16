const mongoose = require('mongoose');

const securityEventSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: [
        'failed_login',
        'login_lockout',
        'rate_limit',
        'waf_block',
        'ip_blocked',
        'ip_unblocked',
        'critical',
      ],
      required: true,
      index: true,
    },
    ip: { type: String, index: true },
    path: String,
    method: String,
    email: String,
    message: String,
    meta: mongoose.Schema.Types.Mixed,
  },
  { timestamps: true }
);

securityEventSchema.index({ createdAt: -1 });

module.exports = mongoose.model('SecurityEvent', securityEventSchema);
