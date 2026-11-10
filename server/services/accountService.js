const User = require('../models/User');
const Medicine = require('../models/Medicine');
const Reminder = require('../models/Reminder');
const AdherenceLog = require('../models/AdherenceLog');
const ChatSession = require('../models/ChatSession');
const PushDevice = require('../models/PushDevice');
const pick = require('../utils/pick');

// Every collection whose documents belong to a user via a `user` field.
// Add new user-owned models here so export and deletion stay complete.
const USER_OWNED = [Medicine, Reminder, AdherenceLog, ChatSession, PushDevice];

const PROFILE_FIELDS = ['name', 'email', 'role', 'age', 'settings', 'emailVerified', 'createdAt'];

exports.exportData = async (user) => {
  // Push subscriptions are device credentials, not user data worth exporting
  const [medicines, reminders, adherenceLogs, chatSessions] = await Promise.all(
    [Medicine, Reminder, AdherenceLog, ChatSession].map(Model => Model.find({ user: user._id }).lean())
  );
  return {
    exportedAt: new Date().toISOString(),
    user: pick(user.toObject(), PROFILE_FIELDS),
    medicines, reminders, adherenceLogs, chatSessions
  };
};

exports.deleteAccount = async (userId) => {
  await Promise.all(USER_OWNED.map(Model => Model.deleteMany({ user: userId })));
  await User.deleteOne({ _id: userId });
};
