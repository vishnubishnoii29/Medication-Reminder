const Reminder = require('../models/Reminder');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const pick = require('../utils/pick');
const { sortByTime } = require('../utils/timezone');
const { LOOKBACK_MS } = require('../services/missedDoseService');
const Medicine = require('../models/Medicine');
const AdherenceLog = require('../models/AdherenceLog');

const MAX_REMINDERS_PER_USER = 500;
// Changing any of these restarts the schedule: see Reminder.scheduleStartsAt
const SCHEDULE_FIELDS = ['time', 'frequency', 'daysOfWeek', 'status'];
const ALLOWED = ['medicine', 'title', 'time', 'frequency', 'daysOfWeek', 'notificationMethod', 'priority', 'status'];

// A reminder may only point at one of the caller's own medicines.
const ownsMedicine = (medicineId, userId) => Medicine.exists({ _id: medicineId, user: userId });

exports.createReminder = catchAsync(async (req, res, next) => {
  const body = pick(req.body, ALLOWED);
  if (!body.medicine || !(await ownsMedicine(body.medicine, req.user.id))) {
    return next(new AppError('Please choose one of your own medicines', 400));
  }

  if (await Reminder.countDocuments({ user: req.user.id }) >= MAX_REMINDERS_PER_USER) {
    return next(new AppError(`You can have at most ${MAX_REMINDERS_PER_USER} reminders`, 409));
  }

  // A reminder made at 08:05 for 08:00 waits for tomorrow instead of firing as "late"
  const newReminder = await Reminder.create({ ...body, user: req.user.id, scheduleStartsAt: new Date() });

  res.status(201).json({
    status: 'success',
    data: newReminder
  });
});

exports.getAllReminders = catchAsync(async (req, res) => {
  // 'time' is a 12-hour string, so a database sort would put 01:00 PM before 06:00 AM
  const reminders = sortByTime(await Reminder.find({ user: req.user.id }));

  res.status(200).json({
    status: 'success',
    results: reminders.length,
    data: reminders
  });
});

exports.updateReminder = catchAsync(async (req, res, next) => {
  const body = pick(req.body, ALLOWED);
  if (body.medicine && !(await ownsMedicine(body.medicine, req.user.id))) {
    return next(new AppError('Please choose one of your own medicines', 400));
  }

  // Update validators don't see the stored document, so check the custom-days rule on the merged values
  const existing = await Reminder.findOne({ _id: req.params.id, user: req.user.id });
  if (!existing) {
    return next(new AppError('No reminder found with that ID', 404));
  }
  const frequency = body.frequency ?? existing.frequency;
  const days = body.daysOfWeek ?? existing.daysOfWeek;
  if (frequency === 'custom' && !(days && days.length)) {
    return next(new AppError('Choose at least one day for a custom schedule', 400));
  }

  if (SCHEDULE_FIELDS.some(f => body[f] !== undefined)) body.scheduleStartsAt = new Date();

  const reminder = await Reminder.findOneAndUpdate(
    { _id: req.params.id, user: req.user.id },
    body,
    { returnDocument: 'after', runValidators: true }
  );

  if (!reminder) {
    return next(new AppError('No reminder found with that ID', 404));
  }

  res.status(200).json({
    status: 'success',
    data: reminder
  });
});

exports.deleteReminder = catchAsync(async (req, res, next) => {
  const reminder = await Reminder.findOneAndDelete({ _id: req.params.id, user: req.user.id });

  if (!reminder) {
    return next(new AppError('No reminder found with that ID', 404));
  }

  res.status(204).send();
});

// POST /reminders/:id/snooze { minutes }: re-alert after 5, 10 or 15 minutes
exports.snoozeReminder = catchAsync(async (req, res, next) => {
  const { minutes } = req.body;
  if (![5, 10, 15].includes(minutes)) {
    return next(new AppError('Snooze must be 5, 10 or 15 minutes', 400));
  }

  const current = await Reminder.findOne({ _id: req.params.id, user: req.user.id });
  if (!current) return next(new AppError('No reminder found with that ID', 404));
  // Snooze re-alerts about the latest fired dose, so there must be a recent one (otherwise it would
  // schedule an alert for a dose that never came, or one from long ago)
  if (!current.lastTriggered || Date.now() - current.lastTriggered.getTime() > LOOKBACK_MS) {
    return next(new AppError('There is no recent dose to snooze', 409));
  }
  // Snoozing a dose that is already taken would re-fire it and double-count stock
  if (current.lastTriggered && await AdherenceLog.exists({
    reminder: current._id, scheduledFor: current.lastTriggered, status: 'taken'
  })) {
    return next(new AppError('That dose is already taken', 409));
  }

  const reminder = await Reminder.findOneAndUpdate(
    { _id: req.params.id, user: req.user.id },
    { snoozedUntil: new Date(Date.now() + minutes * 60 * 1000) },
    { returnDocument: 'after' }
  );
  if (!reminder) return next(new AppError('No reminder found with that ID', 404));

  res.status(200).json({ status: 'success', data: reminder });
});
