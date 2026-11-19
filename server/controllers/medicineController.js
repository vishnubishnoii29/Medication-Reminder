const Medicine = require('../models/Medicine');
const Reminder = require('../models/Reminder');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const pick = require('../utils/pick');

const FILTERABLE = ['status', 'type', 'priority', 'frequency'];
const SORTABLE = ['name', 'createdAt', 'updatedAt', 'priority', 'status'];
const MAX_LIMIT = 100;
const MAX_MEDICINES_PER_USER = 200;
const INVENTORY_FIELDS = ['totalQuantity', 'currentQuantity', 'alertThreshold'];
const ALLOWED = ['name', 'dosage', 'type', 'frequency', 'instruction', 'priority', 'inventory', 'notes', 'status'];

exports.createMedicine = catchAsync(async (req, res, next) => {
  if (await Medicine.countDocuments({ user: req.user.id }) >= MAX_MEDICINES_PER_USER) {
    return next(new AppError(`You can have at most ${MAX_MEDICINES_PER_USER} medicines`, 409));
  }
  const newMedicine = await Medicine.create({ ...pick(req.body, ALLOWED), user: req.user.id });

  res.status(201).json({
    status: 'success',
    data: newMedicine
  });
});

exports.getAllMedicines = catchAsync(async (req, res) => {
  // Only these fields can be filtered on, and only by a plain string value
  const queryObj = {};
  FILTERABLE.forEach(field => {
    if (typeof req.query[field] === 'string') queryObj[field] = req.query[field];
  });

  // Find medicines belonging to current user
  queryObj.user = req.user.id;

  let query = Medicine.find(queryObj);

  // Sorting (a repeated ?sort=a&sort=b arrives as an array, so only accept a string)
  const sortParam = typeof req.query.sort === 'string' ? req.query.sort : '';
  const sortFields = sortParam.split(',').filter(f => SORTABLE.includes(f.replace(/^-/, '')));
  query = query.sort(sortFields.length ? sortFields.join(' ') : '-createdAt');

  // Pagination: positive whole numbers, at most MAX_LIMIT per page
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(req.query.limit, 10) || 100));
  const skip = (page - 1) * limit;
  query = query.skip(skip).limit(limit);

  const medicines = await query;

  res.status(200).json({
    status: 'success',
    results: medicines.length,
    data: medicines
  });
});

exports.getMedicine = catchAsync(async (req, res, next) => {
  const medicine = await Medicine.findOne({ _id: req.params.id, user: req.user.id });

  if (!medicine) {
    return next(new AppError('No medicine found with that ID', 404));
  }

  res.status(200).json({
    status: 'success',
    data: medicine
  });
});

exports.updateMedicine = catchAsync(async (req, res, next) => {
  const update = pick(req.body, ALLOWED);
  // Update only the inventory fields that were sent: replacing the whole sub-document reset the
  // others (a lone currentQuantity wiped totalQuantity and switched low-stock tracking off)
  if (update.inventory && typeof update.inventory === 'object') {
    INVENTORY_FIELDS.forEach(f => {
      if (update.inventory[f] !== undefined) update[`inventory.${f}`] = update.inventory[f];
    });
  }
  delete update.inventory;

  const medicine = await Medicine.findOneAndUpdate(
    { _id: req.params.id, user: req.user.id },
    update,
    { returnDocument: 'after', runValidators: true }
  );

  if (!medicine) {
    return next(new AppError('No medicine found with that ID', 404));
  }

  res.status(200).json({
    status: 'success',
    data: medicine
  });
});

exports.deleteMedicine = catchAsync(async (req, res, next) => {
  const medicine = await Medicine.findOneAndDelete({ _id: req.params.id, user: req.user.id });

  if (!medicine) {
    return next(new AppError('No medicine found with that ID', 404));
  }

  // Its reminders have nothing left to remind about. Adherence history is kept for the analytics.
  await Reminder.deleteMany({ medicine: medicine._id, user: req.user.id });

  res.status(204).send();
});
