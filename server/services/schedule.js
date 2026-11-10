const { formatTime, weekdayInTz, calendarInTz } = require('../utils/timezone');

const GUARD_MS = 50 * 1000; // never fire twice within the same minute (restarts/overlaps)

// Pure: does the reminder's frequency include this calendar day (in tz)? Ignores time of day.
const runsOn = ({ frequency, createdAt }, date, tz) => {
  if (frequency === 'weekly') return weekdayInTz(date, tz) === weekdayInTz(createdAt, tz);
  if (frequency === 'monthly') {
    const day = calendarInTz(date, tz);
    return day.day === Math.min(calendarInTz(createdAt, tz).day, day.daysInMonth);
  }
  return true;
};

// Pure: should this reminder fire at `now` for a user in timezone `tz`?
// `custom` frequency has no day picker yet, so it behaves as daily.
const isDue = (reminder, now, tz) => {
  const { time, lastTriggered, snoozedUntil } = reminder;

  if (lastTriggered && now - lastTriggered < GUARD_MS) return false;
  if (snoozedUntil) return now >= snoozedUntil;
  if (formatTime(now, tz) !== time) return false;

  return runsOn(reminder, now, tz);
};

module.exports = { isDue, runsOn };
