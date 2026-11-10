const cron = require('node-cron');
const Reminder = require('../models/Reminder');
const logger = require('../config/logger');
const { sendEmail } = require('./emailService');
const { formatTime, DEFAULT_TZ } = require('../utils/timezone');

const init = (io) => {
  // Run every minute
  cron.schedule('* * * * *', async () => {
    try {
      const now = new Date();

      // Reminder.time is a wall-clock string ('08:00 AM') in each user's own timezone,
      // so match per user instead of against the server clock.
      const active = await Reminder.find({ status: 'active' })
        .populate('user', 'email name settings');

      const due = active.filter(r => {
        if (!r.user) return false;
        const tz = r.user.settings?.timezone || DEFAULT_TZ;
        if (formatTime(now, tz) !== r.time) return false;
        // Don't fire twice within the same minute (e.g. after a restart/overlap)
        return !r.lastTriggered || now - r.lastTriggered > 50 * 1000;
      });

      if (due.length === 0) return;
      logger.info(`Found ${due.length} reminders due`);

      for (const reminder of due) {
        try {
          const medName = reminder.medicine?.name || 'your medicine';
          const medDose = reminder.medicine?.dosage ? ` (${reminder.medicine.dosage})` : '';
          const message = `It's time to take your ${medName}${medDose}`;

          // 1. Real-time alert to the user's private socket room
          io.to(reminder.user._id.toString()).emit('reminder_alert', {
            reminderId: reminder._id,
            title: reminder.title,
            medicine: reminder.medicine,
            message
          });

          // 2. Email
          if (reminder.notificationMethod === 'email' || reminder.user.settings?.notifications?.email) {
            try {
              await sendEmail({
                to: reminder.user.email,
                subject: `Medication reminder: ${reminder.title}`,
                text: `Hi ${reminder.user.name},\n\n${message}.\n\n- MediMind.ai`
              });
            } catch (mailErr) {
              logger.error(`Email failed for ${reminder.user.email}: ${mailErr.message}`);
            }
          }

          // 3. Mark as triggered
          reminder.lastTriggered = now;
          await reminder.save();
        } catch (reminderErr) {
          logger.error(`Failed to process reminder ${reminder._id}:`, reminderErr);
        }
      }
    } catch (err) {
      logger.error('Error in cron job execution:', err);
    }
  });

  logger.info('Cron Scheduler initialized.');
};

module.exports = { init };
