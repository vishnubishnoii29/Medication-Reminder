// Timezone helpers (IANA names, e.g. "Asia/Kolkata")
const DEFAULT_TZ = 'Asia/Kolkata';

const isValidTimezone = (tz) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

// Format "now" as '08:00 AM' in the given timezone (matches Reminder.time)
const formatTime = (date, tz) => {
  const timeZone = isValidTimezone(tz) ? tz : DEFAULT_TZ;
  return new Intl.DateTimeFormat('en-US', {
    hour: '2-digit', minute: '2-digit', hour12: true, timeZone
  }).format(date).replace(/\u202f/g, ' ');
};

// Calendar date in the given timezone as 'YYYY-MM-DD' (used to compare "same local day")
const dateKey = (date, tz) => {
  const timeZone = isValidTimezone(tz) ? tz : DEFAULT_TZ;
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone
  }).format(date);
};

// Weekday (0 = Sunday ... 6 = Saturday) in the given timezone
const weekdayInTz = (date, tz) => {
  const [y, m, d] = dateKey(date, tz).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

// Year, month (1-12), day of month and length of that month, in the given timezone
const calendarInTz = (date, tz) => {
  const [year, month, day] = dateKey(date, tz).split('-').map(Number);
  return { year, month, day, daysInMonth: new Date(Date.UTC(year, month, 0)).getUTCDate() };
};

// Hour of day (0-23) in the given timezone
const hourInTz = (date, tz) => {
  const timeZone = isValidTimezone(tz) ? tz : DEFAULT_TZ;
  const hour = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(date);
  return Number(hour) % 24;
};

module.exports = { DEFAULT_TZ, isValidTimezone, formatTime, dateKey, weekdayInTz, calendarInTz, hourInTz };
