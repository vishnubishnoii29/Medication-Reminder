const mongoose = require('mongoose');

const reminderSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.ObjectId,
    ref: 'User',
    required: [true, 'Reminder must belong to a user']
  },
  medicine: {
    type: mongoose.Schema.ObjectId,
    ref: 'Medicine',
    required: [true, 'Reminder must be linked to a medicine']
  },
  title: {
    type: String,
    required: [true, 'Reminder must have a title']
  },
  time: {
    type: String, // E.g., '08:00 AM'
    required: [true, 'Reminder must have a time'],
    match: [/^(0[1-9]|1[0-2]):[0-5]\d (AM|PM)$/, 'Time must look like 08:00 AM']
  },
  cronExpression: {
    type: String // Optional, for node-cron execution
  },
  frequency: {
    type: String,
    enum: ['daily', 'weekly', 'monthly', 'custom'],
    default: 'daily'
  },
  notificationMethod: {
    type: String,
    enum: ['browser', 'email', 'sms'],
    default: 'browser'
  },
  priority: {
    type: String,
    enum: ['low', 'medium', 'high'],
    default: 'medium'
  },
  status: {
    type: String,
    enum: ['active', 'inactive'],
    default: 'active'
  },
  // For frequency 'custom': weekdays to run on, 0 = Sunday ... 6 = Saturday (user's timezone)
  daysOfWeek: {
    type: [Number],
    set: v => (Array.isArray(v) ? [...new Set(v)].sort((a, b) => a - b) : v),
    validate: [
      days => days.every(d => Number.isInteger(d) && d >= 0 && d <= 6),
      'Days must be whole numbers from 0 (Sunday) to 6 (Saturday)'
    ]
  },
  lastTriggered: Date,
  snoozedUntil: Date
}, {
  timestamps: true
});

reminderSchema.pre('validate', function() {
  if (this.frequency === 'custom' && !(this.daysOfWeek && this.daysOfWeek.length)) {
    this.invalidate('daysOfWeek', 'Choose at least one day for a custom schedule');
  }
});

// Populate medicine data by default
reminderSchema.pre(/^find/, function() {
  this.populate({
    path: 'medicine',
    select: 'name dosage type instruction'
  });
});

const Reminder = mongoose.model('Reminder', reminderSchema);
module.exports = Reminder;
