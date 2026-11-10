const PushDevice = require('../models/PushDevice');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const { isEnabled } = require('../services/pushService');

exports.getPublicKey = (req, res) => {
  res.status(200).json({
    status: 'success',
    data: isEnabled() ? { enabled: true, publicKey: process.env.VAPID_PUBLIC_KEY } : { enabled: false }
  });
};

exports.subscribe = catchAsync(async (req, res, next) => {
  if (!isEnabled()) return next(new AppError('Push notifications are not configured on this server', 503));

  const { endpoint, keys } = req.body.subscription || {};
  const valid = typeof endpoint === 'string' && endpoint.startsWith('https://')
    && typeof keys?.p256dh === 'string' && typeof keys?.auth === 'string';
  if (!valid) return next(new AppError('A valid push subscription is required', 400));

  const doc = await PushDevice.findOneAndUpdate(
    { endpoint },
    { user: req.user._id, keys: { p256dh: keys.p256dh, auth: keys.auth }, userAgent: req.get('user-agent') },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  res.status(201).json({ status: 'success', data: { id: doc._id } });
});

exports.unsubscribe = catchAsync(async (req, res) => {
  await PushDevice.deleteOne({ endpoint: req.body.endpoint, user: req.user._id });
  res.status(204).send();
});
