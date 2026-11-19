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

// Reminders handled at the same time. Sending one by one let a large batch of slow emails run
// past the one-minute schedule; an unbounded burst would overload the mail and push services.
const BATCH_SIZE = 10;

const notify = async (io, reminder) => {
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
};

// Returns true when this call claimed the dose and sent it.
const processReminder = async (io, reminder, now) => {
  try {
    // Claim the dose BEFORE sending, with a compare-and-set on the lastTriggered we read: only one
    // caller can win, so two overlapping ticks or server instances (a deploy briefly runs both)
    // cannot send it twice. If the write fails we send nothing; the old order (send, then save)
    // re-sent the alert every minute whenever the save failed.
    const claim = await Reminder.updateOne(
      { _id: reminder._id, lastTriggered: reminder.lastTriggered ?? null },
      { $set: { lastTriggered: now }, $unset: { snoozedUntil: 1 } },
      { timestamps: false }
    );
    if (claim.modifiedCount !== 1) return false;

    await notify(io, reminder);
    return true;
  } catch (reminderErr) {
    logger.error(`Failed to process reminder ${reminder._id}:`, reminderErr);
    return false;
  }
};

// One pass of the scheduler: log overdue doses as missed, then fire everything that is due now.
const tick = async (io, now = new Date()) => {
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

    // A reminder whose medicine was deleted has nothing to remind about (deleting a medicine now
    // removes its reminders; this cleans up ones left by older versions)
    const orphans = active.filter(r => !r.medicine);
    if (orphans.length) {
      await Reminder.updateMany({ _id: { $in: orphans.map(r => r._id) } }, { status: 'inactive' });
      logger.warn(`Deactivated ${orphans.length} reminders whose medicine no longer exists`);
    }

    // isDue handles frequency, snooze and the same-minute de-dupe guard
    // A medicine marked inactive or completed stops reminding without losing its reminders
    const due = active.filter(r => r.medicine && r.user
      && (!r.medicine.status || r.medicine.status === 'active')
      && isDue(r, now, r.user.settings?.timezone || DEFAULT_TZ));

    if (due.length === 0) return 0;
    logger.info(`Found ${due.length} reminders due`);

    let sent = 0;
    for (let i = 0; i < due.length; i += BATCH_SIZE) {
      const results = await Promise.all(due.slice(i, i + BATCH_SIZE).map(r => processReminder(io, r, now)));
      sent += results.filter(Boolean).length;
    }
    return sent;
  } catch (err) {
    logger.error('Error in cron job execution:', err);
    return 0;
  }
};

const init = (io) => {
  // Run every minute. A pass that is still running (a slow mail service) makes the next one wait
  // its turn instead of overlapping it.
  let running = false;
  cron.schedule('* * * * *', async () => {
    if (running) return;
    running = true;
    try {
      await tick(io);
    } finally {
      running = false;
    }
  });

  logger.info('Cron Scheduler initialized.');
};

module.exports = { init, tick };
