const catchAsync = require('../utils/catchAsync');
const aiService = require('../services/aiService');
const Reminder = require('../models/Reminder');
const AdherenceLog = require('../models/AdherenceLog');
const Medicine = require('../models/Medicine');
const { dateKey, formatTime, calendarInTz, weekdayInTz, hourInTz, minutesOfDay, sortByTime, DEFAULT_TZ } = require('../utils/timezone');

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_MS = 24 * 60 * 60 * 1000;
const SLOT_WINDOW_DAYS = 90;

exports.getDashboardStats = catchAsync(async (req, res) => {
  // Aggregate basic stats
  const totalReminders = await Reminder.countDocuments({ user: req.user.id });
  const activeReminders = await Reminder.countDocuments({ user: req.user.id, status: 'active' });

  // Calculate real adherence rate from AdherenceLog
  const takenCount = await AdherenceLog.countDocuments({ user: req.user.id, status: 'taken' });
  const missedCount = await AdherenceLog.countDocuments({ user: req.user.id, status: 'missed' });
  
  let adherenceRate = 0;
  if (takenCount + missedCount > 0) {
    adherenceRate = parseFloat(((takenCount / (takenCount + missedCount)) * 100).toFixed(1));
  }

  // Weekly trends for the past 7 local days, bucketed in the user's own timezone
  const tz = req.user.settings?.timezone || DEFAULT_TZ;
  const now = new Date();
  const recentLogs = await AdherenceLog.find({
    user: req.user.id,
    date: { $gte: new Date(now.getTime() - 8 * DAY_MS) } // 8 days so a timezone offset can't clip day 1
  });

  // Step back by calendar day, not by 24 hours: on a daylight-saving day 24 h can skip or repeat a date
  const today = calendarInTz(now, tz);
  const weeklyTrends = [];
  for (let i = 6; i >= 0; i--) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day - i, 12));
    const key = day.toISOString().slice(0, 10);
    const dayLogs = recentLogs.filter(log => dateKey(log.date, tz) === key);
    const taken = dayLogs.filter(l => l.status === 'taken').length;

    weeklyTrends.push({
      name: DAY_NAMES[day.getUTCDay()],
      percentage: dayLogs.length > 0 ? Math.round((taken / dayLogs.length) * 100) : 0,
      logs: dayLogs.length // 0 means "no doses that day", which the percentage alone cannot say
    });
  }

  // Best and worst time of day, over the last 90 days, computed in the database
  const slots = await AdherenceLog.aggregate([
    { $match: { user: req.user._id, date: { $gte: new Date(now.getTime() - SLOT_WINDOW_DAYS * DAY_MS) } } },
    { $lookup: { from: Reminder.collection.name, localField: 'reminder', foreignField: '_id', as: 'r' } },
    { $unwind: '$r' },
    { $group: {
        _id: '$r.time',
        taken: { $sum: { $cond: [{ $eq: ['$status', 'taken'] }, 1, 0] } },
        total: { $sum: 1 }
    } }
  ]);
  // No history means no answer: do not invent "best" and "worst" times
  let bestTime = null;
  let worstTime = null;
  let maxRate = -1;
  let minRate = 2;
  sortByTime(slots.map(sl => ({ ...sl, time: sl._id }))).forEach(slot => {
    const rate = slot.taken / slot.total;
    if (rate > maxRate) { maxRate = rate; bestTime = slot.time; }
    if (rate < minRate) { minRate = rate; worstTime = slot.time; }
  });

  // Fetch recent activity
  const recentLogsForActivity = await AdherenceLog.find({ user: req.user.id })
    .sort({ date: -1 })
    .limit(5)
    .populate('reminder');

  const recentActivity = recentLogsForActivity.map(log => {
    const medName = log.reminder && log.reminder.medicine ? log.reminder.medicine.name : 'Medicine';
    return {
      text: `${log.status === 'taken' ? 'Took' : 'Missed'} ${medName}`,
      time: formatTime(new Date(log.date), tz),
      color: log.status === 'taken' ? 'bg-emerald-500' : 'bg-red-500'
    };
  });

  // Calculate medicine distribution
  const userMeds = await Medicine.find({ user: req.user.id });
  const distribution = {};
  userMeds.forEach(med => {
    const type = med.type || 'Others';
    distribution[type] = (distribution[type] || 0) + 1;
  });
  
  const colors = ['#2563EB', '#7C3AED', '#06B6D4', '#F43F5E', '#10B981'];
  const medicineDistribution = Object.keys(distribution).map((key, idx) => ({
    name: key,
    value: distribution[key],
    color: colors[idx % colors.length]
  }));

  const stats = {
    adherence_rate: adherenceRate,
    missed_reminders: missedCount,
    weekly_trends: weeklyTrends,
    best_time: bestTime,
    worst_time: worstTime,
    total_reminders: totalReminders,
    active_reminders: activeReminders,
    recent_activity: recentActivity,
    medicine_distribution: medicineDistribution
  };

  res.status(200).json({
    status: 'success',
    data: stats
  });
});

exports.getAIPrediction = catchAsync(async (req, res) => {
  const tz = req.user.settings?.timezone || DEFAULT_TZ;
  const now = new Date();

  // Same definition the model was trained on (scripts/export-adherence.js): the pooled
  // taken / (taken + missed) rate over the 21 days before the dose being predicted
  const since = new Date(now.getTime() - aiService.WINDOW_DAYS * DAY_MS);
  const [taken, missed] = await Promise.all(['taken', 'missed'].map(status =>
    AdherenceLog.countDocuments({ user: req.user.id, status, date: { $gte: since } })));
  const total = taken + missed;
  const pooledRate = total >= aiService.MIN_DOSES ? parseFloat((taken / total).toFixed(4)) : null;

  // The model predicts a particular dose, so use the hour and weekday of the user's NEXT scheduled
  // dose (in their timezone), not of this request. Without reminders, fall back to the current time.
  // The model counts weekdays from Monday = 0, JavaScript from Sunday = 0.
  const times = (await Reminder.find({ user: req.user.id, status: 'active' })
    .select('time').setOptions({ noPopulate: true }).lean())
    .map(r => minutesOfDay(r.time)).filter(m => m < 24 * 60).sort((a, b) => a - b);
  const nowMinutes = minutesOfDay(formatTime(now, tz));
  const later = times.find(m => m > nowMinutes);
  const nextMinutes = later !== undefined ? later : times[0]; // none left today: first one tomorrow
  const dayOffset = times.length && later === undefined ? 1 : 0;

  const userData = {
    userId: req.user.id,
    past_adherence_rates: pooledRate === null ? null : [pooledRate],
    hour: nextMinutes !== undefined ? Math.floor(nextMinutes / 60) : hourInTz(now, tz),
    day_of_week: (((weekdayInTz(now, tz) + dayOffset) % 7) + 6) % 7
  };

  const prediction = await aiService.getPrediction(userData);

  res.status(200).json({
    status: 'success',
    data: prediction
  });
});
