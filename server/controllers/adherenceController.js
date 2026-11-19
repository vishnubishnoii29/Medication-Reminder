const Reminder = require('../models/Reminder');
const AdherenceLog = require('../models/AdherenceLog');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const { dateKey, DEFAULT_TZ, sortByTime } = require('../utils/timezone');
const { consumeDose } = require('../services/inventoryService');
const { runsOn } = require('../services/schedule');
const { LOOKBACK_MS } = require('../services/missedDoseService');

// POST /adherence { reminderId }: confirm the dose from the reminder's most recent firing.
exports.markTaken = catchAsync(async (req, res, next) => {
  if (!req.body.reminderId) return next(new AppError('reminderId is required', 400));

  const reminder = await Reminder.findOne({ _id: req.body.reminderId, user: req.user.id });
  if (!reminder) return next(new AppError('No reminder found with that ID', 404));
  if (!reminder.medicine) return next(new AppError('The medicine for this reminder was deleted', 409));
  if (!reminder.lastTriggered) return next(new AppError('Nothing to confirm yet', 409));

  const now = new Date();
  // Only recent firings can be confirmed (the UI never offers older ones)
  if (now - reminder.lastTriggered > LOOKBACK_MS) {
    return next(new AppError('That dose is too old to confirm', 409));
  }
  const scheduledFor = reminder.lastTriggered;
  const filter = { reminder: reminder._id, scheduledFor };
  const update = {
    $set: { user: req.user._id, status: 'taken', takenAt: now },
    $setOnInsert: { date: scheduledFor }
  };

  let previous;
  try {
    previous = await AdherenceLog.findOneAndUpdate(filter, update, { upsert: true, returnDocument: 'before' });
  } catch (err) {
    if (err.code !== 11000) throw err;
    // Lost an upsert race with a concurrent request: the other one recorded it; treat as a repeat.
    previous = { status: 'taken' };
  }

  // Only the transition into "taken" uses a unit of stock (repeat taps change nothing).
  const firstTime = !previous || previous.status !== 'taken';
  const inventory = firstTime
    ? await consumeDose(reminder.medicine._id, req.app.get('io'))
    : { currentQuantity: undefined, lowStock: false };

  // Confirming the dose cancels any pending snooze for it.
  if (reminder.snoozedUntil) await Reminder.updateOne({ _id: reminder._id }, { $unset: { snoozedUntil: 1 } });

  const log = await AdherenceLog.findOne(filter);
  res.status(200).json({ status: 'success', data: log, inventory });
});

// GET /adherence/today: each active reminder with where it stands today (user's local day).
exports.getToday = catchAsync(async (req, res) => {
  const tz = req.user.settings?.timezone || DEFAULT_TZ;
  const today = dateKey(new Date(), tz);

  const now = new Date();
  const all = sortByTime(await Reminder.find({ user: req.user.id, status: 'active' }));
  const firedOn = (r) => r.lastTriggered && dateKey(r.lastTriggered, tz) === today;
  // Today's schedule: reminders whose frequency includes today, plus any that already fired today (e.g. a snooze)
  const reminders = all.filter(r => firedOn(r) || runsOn(r, now, tz));
  const firedToday = reminders.filter(firedOn);
  const logs = await AdherenceLog.find({
    reminder: { $in: firedToday.map(r => r._id) },
    scheduledFor: { $in: firedToday.map(r => r.lastTriggered) }
  });
  const statusByKey = new Map(logs.map(l => [`${l.reminder}|${l.scheduledFor.getTime()}`, l.status]));

  const data = reminders.map(r => {
    const fired = firedToday.includes(r);
    const status = fired
      ? statusByKey.get(`${r._id}|${r.lastTriggered.getTime()}`) || 'pending'
      : 'upcoming';
    return { reminderId: r._id, title: r.title, medicine: r.medicine, time: r.time, status };
  });

  res.status(200).json({ status: 'success', data });
});
