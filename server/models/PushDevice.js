const mongoose = require('mongoose');

// One browser/device endpoint registered for Web Push. The endpoint URL is unique, so a browser
// that signs in as a different account is moved to that account rather than duplicated.
const pushSubscriptionSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.ObjectId, ref: 'User', required: true, index: true },
  endpoint: { type: String, required: true, unique: true },
  keys: {
    p256dh: { type: String, required: true },
    auth: { type: String, required: true }
  },
  userAgent: String
}, { timestamps: true });

module.exports = mongoose.model('PushDevice', pushSubscriptionSchema);
