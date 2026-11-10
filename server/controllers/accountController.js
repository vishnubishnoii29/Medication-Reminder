const User = require('../models/User');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const accountService = require('../services/accountService');

// GET /auth/export: everything we hold about the caller, as a JSON download.
exports.exportMyData = catchAsync(async (req, res) => {
  const data = await accountService.exportData(req.user);
  res.setHeader('Content-Disposition', 'attachment; filename="medimind-export.json"');
  res.status(200).type('application/json').send(JSON.stringify(data, null, 2));
});

// DELETE /auth/me { password }: permanently remove the account and all of its data.
exports.deleteMe = catchAsync(async (req, res, next) => {
  const { password } = req.body;
  if (!password) return next(new AppError('Please confirm your password to delete your account', 400));

  const user = await User.findById(req.user.id).select('+password');
  if (!user || !(await user.correctPassword(password, user.password))) {
    return next(new AppError('Incorrect password', 401));
  }

  await accountService.deleteAccount(user._id);

  res.cookie('jwt', 'loggedout', { expires: new Date(Date.now() + 10 * 1000), httpOnly: true });
  res.status(204).send();
});
