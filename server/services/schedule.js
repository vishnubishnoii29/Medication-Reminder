const { formatTime, weekdayInTz, calendarInTz } = require('../utils/timezone');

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

// Pure: the scheduled moment (a whole minute, at most `window` minutes ago) that this reminder is
// due for, or null. Looks at its wall-clock time and frequency on the day of that moment.
const dueOccurrence = (reminder, now, tz, window = catchupMinutes()) => {
  const thisMinute = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS;
  for (let back = 0; back <= window; back++) {
    const at = new Date(thisMinute - back * MINUTE_MS);
    if (formatTime(at, tz) === reminder.time && runsOn(reminder, at, tz)) return at;
  }
  return null;
};

// Pure: should this reminder fire at `now` for a user in timezone `tz`?
// `custom` runs on `daysOfWeek`; a legacy custom reminder with no days keeps running daily.
// A reminder that was due a few minutes ago and has not fired for that occurrence yet still fires.
const isDue = (reminder, now, tz) => {
  const { lastTriggered, snoozedUntil } = reminder;

  if (lastTriggered && now - lastTriggered < GUARD_MS) return false;
  if (snoozedUntil) return now >= snoozedUntil;

  const occurrence = dueOccurrence(reminder, now, tz);
  if (!occurrence) return false;
  // Already fired for this occurrence (on time or late)? Then do not fire again.
  return !lastTriggered || lastTriggered < occurrence;
};

module.exports = { isDue, runsOn, dueOccurrence };
