// Export adherence logs as training data for ai_service/train_model.py --csv
// Usage: node scripts/export-adherence.js [output.csv]   (default: ./adherence.csv)
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const User = require('../models/User');
const AdherenceLog = require('../models/AdherenceLog');
const { DEFAULT_TZ, isValidTimezone } = require('../utils/timezone');

const WINDOW_MS = 21 * 24 * 60 * 60 * 1000;
const DEFAULT_RATE = 0.85; // used when a user has no history in the window
const WEEKDAYS = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

const localParts = (date, tz) => {
  const timeZone = isValidTimezone(tz) ? tz : DEFAULT_TZ;
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: '2-digit', hourCycle: 'h23', weekday: 'short', timeZone
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t).value;
  return { hour: parseInt(get('hour'), 10) % 24, weekday: WEEKDAYS[get('weekday')] };
};

const run = async () => {
  await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/medimind');
  const users = await User.find({}).select('settings.timezone').lean();
  const out = ['avg_rate,hour,weekday,missed'];

  for (const user of users) {
    const tz = user.settings && user.settings.timezone;
    const logs = (await AdherenceLog.find({ user: user._id }).lean())
      .map((l) => ({ t: new Date(l.scheduledFor || l.date).getTime(), missed: l.status === 'missed' }))
      .filter((l) => !Number.isNaN(l.t))
      .sort((a, b) => a.t - b.t);

    let start = 0;
    let taken = 0;
    let total = 0;
    let j = 0; // logs [start, j) are strictly before the current log
    for (let i = 0; i < logs.length; i++) {
      // add logs strictly before logs[i]
      while (j < logs.length && logs[j].t < logs[i].t) {
        total++; if (!logs[j].missed) taken++; j++;
      }
      // drop logs older than the window
      while (start < j && logs[start].t < logs[i].t - WINDOW_MS) {
        total--; if (!logs[start].missed) taken--; start++;
      }
      const rate = total ? taken / total : DEFAULT_RATE;
      const { hour, weekday } = localParts(new Date(logs[i].t), tz);
      out.push(`${rate.toFixed(4)},${hour},${weekday},${logs[i].missed ? 1 : 0}`);
    }
  }

  const file = path.resolve(process.argv[2] || 'adherence.csv');
  fs.writeFileSync(file, out.join('\n') + '\n');
  console.log(`Wrote ${out.length - 1} rows to ${file}`);
  await mongoose.disconnect();
};

run().catch((e) => { console.error(e); process.exit(1); });
