const Reminder = require('../models/Reminder');
const AdherenceLog = require('../models/AdherenceLog');

const LOOKBACK_MS = 48 * 60 * 60 * 1000; // don't retroactively mark very old firings

// Inserts a `missed` log for every fired dose that got no answer within the grace period.
// Idempotent: the upsert is keyed on (reminder, scheduledFor) and never overwrites an existing
// log, so a `taken` dose stays taken and re-running adds nothing. Returns the number inserted.
exports.LOOKBACK_MS = LOOKBACK_MS;

exports.markMissed = async (now = new Date(), graceMinutes = 60) => {
  // Runs every minute over every recently fired reminder, so fetch only what is used and skip the
  // medicine lookup.
  const reminders = await Reminder.find({
    status: 'active',
    lastTriggered: {
      $lte: new Date(now.getTime() - graceMinutes * 60 * 1000),
      $gte: new Date(now.getTime() - LOOKBACK_MS)
    }
  }).select('user lastTriggered').setOptions({ noPopulate: true }).lean();
  if (reminders.length === 0) return 0;

  const result = await AdherenceLog.bulkWrite(reminders.map(r => ({
    updateOne: {
      filter: { reminder: r._id, scheduledFor: r.lastTriggered },
      update: { $setOnInsert: { user: r.user, date: r.lastTriggered, status: 'missed' } },
      upsert: true
    }
  })), { ordered: false }); // one raced duplicate must not skip the rest of the batch
  return result.upsertedCount;
};
