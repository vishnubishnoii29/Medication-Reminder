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

module.exports = { DEFAULT_TZ, isValidTimezone, formatTime, dateKey };
