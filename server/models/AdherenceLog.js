const mongoose = require('mongoose');

const adherenceLogSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.ObjectId,
    ref: 'User',
    required: [true, 'Log must belong to a user']
  },
  reminder: {
    type: mongoose.Schema.ObjectId,
    ref: 'Reminder',
    required: [true, 'Log must be linked to a reminder']
  },
  date: {
    type: Date,
    default: Date.now
  },
  // The instant the reminder fired; identifies which dose this log answers.
  scheduledFor: {
    type: Date,
    required: [true, 'Log must record when the dose was scheduled']
  },
  takenAt: Date,
  status: {
    type: String,
    enum: ['taken', 'missed'],
    required: [true, 'Log must have a status']
  }
}, {
  timestamps: true
});

// One log per fired dose: makes "taken" idempotent and keeps the missed sweep from double-logging
adherenceLogSchema.index({ reminder: 1, scheduledFor: 1 }, { unique: true });
adherenceLogSchema.index({ user: 1, date: 1 });

const AdherenceLog = mongoose.model('AdherenceLog', adherenceLogSchema);
module.exports = AdherenceLog;
