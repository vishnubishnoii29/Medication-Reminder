const { isDue } = require('../services/schedule');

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
