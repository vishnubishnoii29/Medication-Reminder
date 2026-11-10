const catchAsync = require('../utils/catchAsync');
const aiService = require('../services/aiService');
const Reminder = require('../models/Reminder');
const AdherenceLog = require('../models/AdherenceLog');
const Medicine = require('../models/Medicine');
const { dateKey, formatTime, weekdayInTz, hourInTz, DEFAULT_TZ } = require('../utils/timezone');

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_MS = 24 * 60 * 60 * 1000;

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

  const weeklyTrends = [];
  for (let i = 6; i >= 0; i--) {
    const day = new Date(now.getTime() - i * DAY_MS);
    const key = dateKey(day, tz);
    const dayLogs = recentLogs.filter(log => dateKey(log.date, tz) === key);
    const taken = dayLogs.filter(l => l.status === 'taken').length;

    weeklyTrends.push({
      name: DAY_NAMES[weekdayInTz(day, tz)],
      percentage: dayLogs.length > 0 ? Math.round((taken / dayLogs.length) * 100) : 0
    });
  }

  // Calculate best and worst times
  const allLogs = await AdherenceLog.find({ user: req.user.id }).populate('reminder');
  const timeSlots = {};
  
  allLogs.forEach(log => {
    if (log.reminder && log.reminder.time) {
      const time = log.reminder.time;
      if (!timeSlots[time]) {
        timeSlots[time] = { taken: 0, total: 0 };
      }
      timeSlots[time].total += 1;
      if (log.status === 'taken') {
        timeSlots[time].taken += 1;
      }
    }
  });
  
  let bestTime = "08:00 AM";
  let worstTime = "02:00 PM";
  let maxRate = -1;
  let minRate = 2;
  
  Object.keys(timeSlots).forEach(time => {
    const slot = timeSlots[time];
    const rate = slot.taken / slot.total;
    if (rate > maxRate) {
      maxRate = rate;
      bestTime = time;
    }
    if (rate < minRate) {
      minRate = rate;
      worstTime = time;
    }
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
  // Calculate real past adherence rates for past 3 weeks
  const pastRates = [];
  for (let i = 1; i <= 3; i++) {
    const start = new Date();
    start.setDate(start.getDate() - (i * 7));
    const end = new Date();
    end.setDate(end.getDate() - ((i - 1) * 7));
    
    const weekLogs = await AdherenceLog.find({
      user: req.user.id,
      date: { $gte: start, $lt: end }
    });
    
    const taken = weekLogs.filter(l => l.status === 'taken').length;
    const total = weekLogs.length;
    
    pastRates.push(total > 0 ? parseFloat((taken / total).toFixed(2)) : 0.9); // Default to 0.9 if no data
  }

  // What the model uses: the three weekly rates plus the hour and weekday in the USER's timezone
  // (the AI service runs in UTC, so its own clock would be wrong for most users). The model
  // counts weekdays from Monday = 0, JavaScript from Sunday = 0.
  const tz = req.user.settings?.timezone || DEFAULT_TZ;
  const nowForModel = new Date();
  const userData = {
    userId: req.user.id,
    past_adherence_rates: pastRates,
    hour: hourInTz(nowForModel, tz),
    day_of_week: (weekdayInTz(nowForModel, tz) + 6) % 7
  };

  const prediction = await aiService.getPrediction(userData);

  res.status(200).json({
    status: 'success',
    data: prediction
  });
});
