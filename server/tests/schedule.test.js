const { isDue, dueOccurrence } = require('../services/schedule');

const IST = 'Asia/Kolkata';
const base = (over = {}) => ({
  time: '08:00 AM',
  frequency: 'daily',
  createdAt: new Date('2026-11-04T04:30:00Z'), // Wed 10:00 IST
  lastTriggered: undefined,
  snoozedUntil: undefined,
  ...over
});

describe('isDue', () => {
  test('daily fires when the clock time matches in the user timezone', () => {
    expect(isDue(base(), new Date('2026-11-12T02:30:00Z'), IST)).toBe(true); // 08:00 IST
    expect(isDue(base(), new Date('2026-11-12T08:00:00Z'), IST)).toBe(false); // 13:30 IST
  });

  test('custom behaves as daily', () => {
    expect(isDue(base({ frequency: 'custom' }), new Date('2026-11-12T02:30:00Z'), IST)).toBe(true);
  });

  test('weekly fires only on the weekday of creation (user clock)', () => {
    const weekly = base({ frequency: 'weekly' }); // created Wednesday
    expect(isDue(weekly, new Date('2026-11-11T02:30:00Z'), IST)).toBe(true);  // Wed 08:00 IST
    expect(isDue(weekly, new Date('2026-11-12T02:30:00Z'), IST)).toBe(false); // Thu 08:00 IST
  });

  test('weekly respects the user timezone near midnight, not the server clock', () => {
    // Created Wed 00:30 IST, which is still Tuesday in UTC.
    const weekly = base({ frequency: 'weekly', time: '12:30 AM', createdAt: new Date('2026-11-03T19:00:00Z') });
    expect(isDue(weekly, new Date('2026-11-10T19:00:00Z'), IST)).toBe(true);  // Wed 00:30 IST (Tue UTC)
    expect(isDue(weekly, new Date('2026-11-11T19:00:00Z'), IST)).toBe(false); // Thu 00:30 IST
  });

  test('monthly created on the 31st clamps to the last day of shorter months', () => {
    const monthly = base({ frequency: 'monthly', createdAt: new Date('2026-01-31T05:00:00Z') });
    expect(isDue(monthly, new Date('2026-02-28T02:30:00Z'), IST)).toBe(true);
    expect(isDue(monthly, new Date('2026-02-27T02:30:00Z'), IST)).toBe(false);
    expect(isDue(monthly, new Date('2026-03-31T02:30:00Z'), IST)).toBe(true);
    expect(isDue(monthly, new Date('2026-03-30T02:30:00Z'), IST)).toBe(false);
  });

  test('a snoozed reminder waits for snoozedUntil, then fires regardless of clock time', () => {
    const snoozed = base({ snoozedUntil: new Date('2026-11-12T10:00:00Z') });
    expect(isDue(snoozed, new Date('2026-11-12T02:30:00Z'), IST)).toBe(false); // would match 08:00 IST
    expect(isDue(snoozed, new Date('2026-11-12T09:59:59Z'), IST)).toBe(false);
    expect(isDue(snoozed, new Date('2026-11-12T10:00:00Z'), IST)).toBe(true);
  });

  test('never fires twice within 50 seconds of lastTriggered', () => {
    const now = new Date('2026-11-12T02:30:00Z');
    expect(isDue(base({ lastTriggered: new Date(now - 30 * 1000) }), now, IST)).toBe(false);
    expect(isDue(base({ lastTriggered: new Date(now - 90 * 1000) }), now, IST)).toBe(true);
  });
});

describe('catch-up window (a sleeping or restarting server still delivers recent reminders)', () => {
  const t = (hhmm, day = '2026-11-12') => new Date(`${day}T${hhmm}:00Z`); // 02:30Z = 08:00 IST

  test('fires up to 10 minutes late, but not 11', () => {
    expect(isDue(base(), t('02:30'), IST)).toBe(true);
    expect(isDue(base(), t('02:34'), IST)).toBe(true);  // 4 min late
    expect(isDue(base(), t('02:40'), IST)).toBe(true);  // 10 min late
    expect(isDue(base(), t('02:41'), IST)).toBe(false); // 11 min late: skipped
  });

  test('does not fire again once it has fired for that occurrence, on time or late', () => {
    const onTime = base({ lastTriggered: t('02:30') });
    expect(isDue(onTime, t('02:31'), IST)).toBe(false);
    expect(isDue(onTime, t('02:38'), IST)).toBe(false);

    const late = base({ lastTriggered: new Date('2026-11-12T02:34:05Z') }); // fired 4 min late
    expect(isDue(late, t('02:35'), IST)).toBe(false);
    expect(isDue(late, t('02:40'), IST)).toBe(false);
  });

  test("yesterday's firing does not block today's", () => {
    const yesterday = base({ lastTriggered: new Date('2026-11-11T02:30:02Z') });
    expect(isDue(yesterday, t('02:33'), IST)).toBe(true);
  });

  test('a late catch-up uses the day of the scheduled moment, not of now (across midnight)', () => {
    const lateNight = base({ time: '11:58 PM', frequency: 'custom', daysOfWeek: [2] }); // Tuesdays only
    // 23:58 IST Tue = 18:28Z Tue; server back at 00:02 IST Wed = 18:32Z Tue
    expect(isDue(lateNight, new Date('2026-11-10T18:32:00Z'), IST)).toBe(true);
    // the same wall-clock time on a Wednesday is not a Tuesday occurrence
    expect(isDue(lateNight, new Date('2026-11-11T18:32:00Z'), IST)).toBe(false);
  });

  test('a weekly reminder is still caught up on its own weekday only', () => {
    const weekly = base({ frequency: 'weekly' }); // created Wednesday
    expect(isDue(weekly, new Date('2026-11-11T02:35:00Z'), IST)).toBe(true);  // Wed, 5 min late
    expect(isDue(weekly, new Date('2026-11-12T02:35:00Z'), IST)).toBe(false); // Thu
  });

  test('a snooze is unaffected by the window', () => {
    const snoozed = base({ snoozedUntil: new Date('2026-11-12T10:00:00Z') });
    expect(isDue(snoozed, t('02:34'), IST)).toBe(false);
  });

  test('the window length can be changed or switched off', () => {
    const old = process.env.CATCHUP_MINUTES;
    try {
      process.env.CATCHUP_MINUTES = '0';
      expect(isDue(base(), t('02:31'), IST)).toBe(false);
      expect(isDue(base(), t('02:30'), IST)).toBe(true);
      process.env.CATCHUP_MINUTES = '30';
      expect(isDue(base(), t('02:59'), IST)).toBe(true);
      process.env.CATCHUP_MINUTES = 'junk';
      expect(isDue(base(), t('02:40'), IST)).toBe(true); // falls back to 10
    } finally {
      if (old === undefined) delete process.env.CATCHUP_MINUTES; else process.env.CATCHUP_MINUTES = old;
    }
  });

  test('dueOccurrence returns the scheduled minute', () => {
    expect(dueOccurrence(base(), t('02:34'), IST).toISOString()).toBe('2026-11-12T02:30:00.000Z');
    expect(dueOccurrence(base(), t('03:50'), IST)).toBeNull();
  });
});
