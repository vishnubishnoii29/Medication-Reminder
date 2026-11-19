const { formatTime, weekdayInTz, calendarInTz, dateKey, minutesOfDay } = require('../utils/timezone');

const GUARD_MS = 50 * 1000; // never fire twice within the same minute (restarts/overlaps)
const MINUTE_MS = 60 * 1000;

// How late a reminder may still fire. A free host can sleep or restart for a minute or two; a
// reminder due in that gap is sent when the server is back, as long as it is this recent.
// Older ones are skipped (not logged as missed: the server was down, not the patient).
const catchupMinutes = () => {
  const n = Number(process.env.CATCHUP_MINUTES);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 10;
};

// Pure: does the reminder's frequency include this calendar day (in tz)? Ignores time of day.
const runsOn = ({ frequency, createdAt, daysOfWeek }, date, tz) => {
  if (frequency === 'custom' && daysOfWeek && daysOfWeek.length) {
    return daysOfWeek.includes(weekdayInTz(date, tz));
  }
  if (frequency === 'weekly') return weekdayInTz(date, tz) === weekdayInTz(createdAt, tz);
  if (frequency === 'monthly') {
    const day = calendarInTz(date, tz);
    return day.day === Math.min(calendarInTz(createdAt, tz).day, day.daysInMonth);
  }
  return true;
};

// Pure: did the local clock skip over `target` (minutes since midnight) when it reached `at`?
// On a spring-forward night 02:30 never exists; the reminder then fires at the first minute after.
const inSkippedGap = (target, at, tz) => {
  const after = minutesOfDay(formatTime(at, tz));
  const before = minutesOfDay(formatTime(new Date(at.getTime() - MINUTE_MS), tz));
  return after - before > 1 && target > before && target < after;
};

// Pure: the scheduled moment (a whole minute, at most `window` minutes ago) that this reminder is
// due for, or null. Looks at its wall-clock time and frequency on the day of that moment.
// A reminder created or rescheduled after an occurrence (`scheduleStartsAt`) never fires for it:
// making a reminder for 08:00 at 08:05 should wait for tomorrow, not fire as "late".
const dueOccurrence = (reminder, now, tz, window = catchupMinutes()) => {
  const thisMinute = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS;
  const startsAt = reminder.scheduleStartsAt
    ? Math.floor(new Date(reminder.scheduleStartsAt).getTime() / MINUTE_MS) * MINUTE_MS
    : -Infinity;
  const target = minutesOfDay(reminder.time);
  for (let back = 0; back <= window; back++) {
    const at = new Date(thisMinute - back * MINUTE_MS);
    if (at.getTime() < startsAt) break; // everything further back is older still
    if ((formatTime(at, tz) === reminder.time || inSkippedGap(target, at, tz)) && runsOn(reminder, at, tz)) {
      return at;
    }
  }
  return null;
};

// Pure: should this reminder fire at `now` for a user in timezone `tz`?
// `custom` runs on `daysOfWeek`; a legacy custom reminder with no days keeps running daily.
// A reminder that was due a few minutes ago and has not fired for that occurrence yet still fires.
const isDue = (reminder, now, tz) => {
  const { lastTriggered, snoozedUntil } = reminder;

  if (lastTriggered && now - lastTriggered < GUARD_MS) return false;
  if (snoozedUntil) {
    const late = now - snoozedUntil;
    if (late < 0) return false; // still snoozed
    if (late <= catchupMinutes() * MINUTE_MS) return true;
    // A snooze older than the catch-up window is stale (the server was down when it ended):
    // drop it and follow the normal schedule instead of firing a long-gone alert.
  }

  const occurrence = dueOccurrence(reminder, now, tz);
  if (!occurrence) return false;
  // Already fired for this occurrence (on time or late)? Then do not fire again.
  if (lastTriggered && lastTriggered >= occurrence) return false;
  // When the clocks go back, the same wall time happens twice that night: once is enough.
  if (lastTriggered && formatTime(lastTriggered, tz) === reminder.time
      && dateKey(lastTriggered, tz) === dateKey(occurrence, tz)) return false;
  return true;
};

module.exports = { isDue, runsOn, dueOccurrence };
