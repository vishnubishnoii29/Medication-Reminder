const webpush = require('web-push');
const PushDevice = require('../models/PushDevice');
const logger = require('../config/logger');

// Web Push needs a VAPID key pair (generate: npx web-push generate-vapid-keys). Without it the
// feature is simply off: nothing is sent and the API reports `enabled: false`.
const isEnabled = () => Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

const configure = () => {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || process.env.CLIENT_URL || 'mailto:admin@example.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
};

// Sends `payload` to every device the user registered. Never throws; returns how many succeeded.
// Subscriptions the push service reports as gone (404/410) are deleted.
const sendToUser = async (userId, payload) => {
  if (!isEnabled()) return 0;
  configure();

  const subscriptions = await PushDevice.find({ user: userId });
  const body = JSON.stringify(payload);
  let sent = 0;

  await Promise.all(subscriptions.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } },
        body,
        { TTL: 3600, urgency: 'high' } // a reminder an hour late is no longer useful
      );
      sent += 1;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        await PushDevice.deleteOne({ _id: s._id });
      } else {
        logger.error(`Web Push failed (${err.statusCode || 'no status'}): ${err.message}`);
      }
    }
  }));

  return sent;
};

module.exports = { isEnabled, sendToUser };
