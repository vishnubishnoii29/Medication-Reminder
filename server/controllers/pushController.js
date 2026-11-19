const PushDevice = require('../models/PushDevice');
const catchAsync = require('../utils/catchAsync');
const AppError = require('../utils/appError');
const { isEnabled } = require('../services/pushService');

// The server POSTs to every stored endpoint, so accept only the browsers' push services: otherwise a
// user could register any https URL and have this server call it on every reminder.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/,
  /(^|\.)push\.apple\.com$/
];
const MAX_DEVICES_PER_USER = 10;

const isPushServiceUrl = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && PUSH_HOSTS.some(re => re.test(url.hostname));
  } catch {
    return false;
  }
};

exports.getPublicKey = (req, res) => {
  res.status(200).json({
    status: 'success',
    data: isEnabled() ? { enabled: true, publicKey: process.env.VAPID_PUBLIC_KEY } : { enabled: false }
  });
};

exports.subscribe = catchAsync(async (req, res, next) => {
  if (!isEnabled()) return next(new AppError('Push notifications are not configured on this server', 503));

  const { endpoint, keys } = req.body.subscription || {};
  const valid = typeof endpoint === 'string' && endpoint.length <= 2048 && isPushServiceUrl(endpoint)
    && typeof keys?.p256dh === 'string' && typeof keys?.auth === 'string';
  if (!valid) return next(new AppError('A valid push subscription is required', 400));

  const known = await PushDevice.exists({ endpoint });
  if (!known && await PushDevice.countDocuments({ user: req.user._id }) >= MAX_DEVICES_PER_USER) {
    return next(new AppError(`You can register at most ${MAX_DEVICES_PER_USER} devices`, 409));
  }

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
