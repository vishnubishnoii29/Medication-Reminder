const catchAsync = require('../utils/catchAsync');
const User = require('../models/User');
const Medicine = require('../models/Medicine');
const Reminder = require('../models/Reminder');
const AdherenceLog = require('../models/AdherenceLog');

const DAY = 24 * 60 * 60 * 1000;

exports.getStats = catchAsync(async (req, res) => {
  const since = new Date(Date.now() - 6 * DAY);
  since.setHours(0, 0, 0, 0);

  const [totalUsers, totalMedicines, totalReminders, activeReminders, taken, missed, newUsers, recentUsers, dailyLogs] =
    await Promise.all([
      User.countDocuments(),
      Medicine.countDocuments(),
      Reminder.countDocuments(),
      Reminder.countDocuments({ status: 'active' }),
      AdherenceLog.countDocuments({ status: 'taken' }),
      AdherenceLog.countDocuments({ status: 'missed' }),
      User.countDocuments({ createdAt: { $gte: since } }),
      User.find().sort('-createdAt').limit(5).select('name email role createdAt'),
      AdherenceLog.aggregate([
        { $match: { date: { $gte: since } } },
        { $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$date' } },
            taken: { $sum: { $cond: [{ $eq: ['$status', 'taken'] }, 1, 0] } },
            total: { $sum: 1 }
        } },
        { $sort: { _id: 1 } }
      ])
    ]);

  const total = taken + missed;
  res.status(200).json({
    status: 'success',
    data: {
      totalUsers,
      newUsers,
      totalMedicines,
      totalReminders,
      activeReminders,
      adherenceRate: total ? Math.round((taken / total) * 1000) / 10 : 0,
      recentUsers,
      daily: dailyLogs.map(d => ({
        date: d._id,
        adherence: Math.round((d.taken / d.total) * 100),
        logs: d.total
      }))
    }
  });
});
