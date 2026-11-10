const cron = require('node-cron');
const Reminder = require('../models/Reminder');
const logger = require('../config/logger');
const { sendEmail } = require('./emailService');
const { DEFAULT_TZ } = require('../utils/timezone');
const { isDue } = require('./schedule');
const { markMissed } = require('./missedDoseService');
const { shouldEmail, shouldPush } = require('./notificationPolicy');
const { sendToUser } = require('./pushService');

const graceMinutes = () => Number(process.env.MISSED_GRACE_MINUTES) || 60;

const init = (io) => {
  // Run every minute
  cron.schedule('* * * * *', async () => {
    const now = new Date();

    // Doses that fired but got no answer within the grace period become "missed"
    try {
      const marked = await markMissed(now, graceMinutes());
      if (marked > 0) logger.info(`Marked ${marked} doses as missed`);
    } catch (err) {
      logger.error('Missed-dose sweep failed:', err);
    }

    try {

      // Reminder.time is a wall-clock string ('08:00 AM') in each user's own timezone,
      // so match per user instead of against the server clock.
      const active = await Reminder.find({ status: 'active' })
        .populate('user', 'email name settings emailVerified');

      // isDue handles frequency, snooze and the same-minute de-dupe guard
      const due = active.filter(r => r.user && isDue(r, now, r.user.settings?.timezone || DEFAULT_TZ));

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

          // 2. Web Push (reaches devices even when no tab is open); never throws
          if (shouldPush(reminder.user)) {
            await sendToUser(reminder.user._id, {
              title: reminder.title,
              body: message,
              reminderId: reminder._id,
              tag: `reminder-${reminder._id}`,
              url: '/dashboard'
            });
          }

          // 3. Email
          if (shouldEmail(reminder.user, reminder)) {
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

          // 4. Mark as triggered
          reminder.lastTriggered = now;
          reminder.snoozedUntil = undefined;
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
