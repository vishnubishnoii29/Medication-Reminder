const Reminder = require('../models/Reminder');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const pick = require('../utils/pick');
const Medicine = require('../models/Medicine');
const AdherenceLog = require('../models/AdherenceLog');

const ALLOWED = ['medicine', 'title', 'time', 'frequency', 'daysOfWeek', 'notificationMethod', 'priority', 'status'];

// A reminder may only point at one of the caller's own medicines.
const ownsMedicine = (medicineId, userId) => Medicine.exists({ _id: medicineId, user: userId });

exports.createReminder = catchAsync(async (req, res, next) => {
  const body = pick(req.body, ALLOWED);
  if (!body.medicine || !(await ownsMedicine(body.medicine, req.user.id))) {
    return next(new AppError('Please choose one of your own medicines', 400));
  }

  const newReminder = await Reminder.create({ ...body, user: req.user.id });

  res.status(201).json({
    status: 'success',
    data: newReminder
  });
});

exports.getAllReminders = catchAsync(async (req, res) => {
  const reminders = await Reminder.find({ user: req.user.id }).sort('time');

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

  res.status(204).json({
    status: 'success',
    data: null
  });
});

// POST /reminders/:id/snooze { minutes }: re-alert after 5, 10 or 15 minutes
exports.snoozeReminder = catchAsync(async (req, res, next) => {
  const { minutes } = req.body;
  if (![5, 10, 15].includes(minutes)) {
    return next(new AppError('Snooze must be 5, 10 or 15 minutes', 400));
  }

  const current = await Reminder.findOne({ _id: req.params.id, user: req.user.id });
  if (!current) return next(new AppError('No reminder found with that ID', 404));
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
