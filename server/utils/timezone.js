// Timezone helpers (IANA names, e.g. "Asia/Kolkata")
const DEFAULT_TZ = 'Asia/Kolkata';

const validZones = new Map();
const isValidTimezone = (tz) => {
  if (validZones.has(tz)) return validZones.get(tz);
  let ok = true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    ok = false;
  }
  if (validZones.size < 500) validZones.set(tz, ok); // bounded: tz can come from user input
  return ok;
};

// Intl.DateTimeFormat objects are slow to build and the scheduler asks for the same few every
// minute, so keep one per kind and timezone.
const formatters = new Map();
const formatter = (kind, timeZone, options) => {
  const key = `${kind}|${timeZone}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(kind, { ...options, timeZone });
    formatters.set(key, f);
  }
  return f;
};

// Format "now" as '08:00 AM' in the given timezone (matches Reminder.time)
const formatTime = (date, tz) => {
  const timeZone = isValidTimezone(tz) ? tz : DEFAULT_TZ;
  return formatter('en-US', timeZone, { hour: '2-digit', minute: '2-digit', hour12: true })
    .format(date).replace(/\u202f/g, ' ');
};

// Calendar date in the given timezone as 'YYYY-MM-DD' (used to compare "same local day")
const dateKey = (date, tz) => {
  const timeZone = isValidTimezone(tz) ? tz : DEFAULT_TZ;
  return formatter('en-CA', timeZone, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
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
  const hour = formatter('en-GB', timeZone, { hour: 'numeric', hourCycle: 'h23' }).format(date);
  return Number(hour) % 24;
};

// Minutes since midnight for a Reminder.time string ('08:30 AM' -> 510, '12:00 AM' -> 0).
// Sorting the strings themselves puts '01:00 PM' before '06:00 AM', so order by this instead.
const minutesOfDay = (time) => {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(time || '');
  if (!m) return Number.MAX_SAFE_INTEGER; // malformed times go last
  return ((Number(m[1]) % 12) + (m[3] === 'PM' ? 12 : 0)) * 60 + Number(m[2]);
};

// New array in clock order (stable, so equal times keep their relative order)
const sortByTime = (items) => [...items].sort((a, b) => minutesOfDay(a.time) - minutesOfDay(b.time));

module.exports = {
  DEFAULT_TZ, isValidTimezone, formatTime, dateKey, weekdayInTz, calendarInTz, hourInTz, minutesOfDay, sortByTime
};
