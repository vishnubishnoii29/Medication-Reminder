jest.mock('../services/emailService', () => ({ sendEmail: jest.fn().mockResolvedValue({ sent: true }) }));
jest.mock('../services/pushService', () => ({ sendToUser: jest.fn().mockResolvedValue(undefined) }));

const db = require('./helpers/db');
const Medicine = require('../models/Medicine');
const Reminder = require('../models/Reminder');
const { sendEmail } = require('../services/emailService');
const { tick } = require('../services/cronService');
const { formatTime } = require('../utils/timezone');

beforeAll(() => db.connect(), 120000);
afterAll(() => db.disconnect());
beforeEach(async () => { await db.clear(); sendEmail.mockClear(); });

const io = { to: () => ({ emit: jest.fn() }) };
const MIN = 60 * 1000;
const DUE = new Date('2026-03-02T03:00:00Z'); // 08:30 AM in Asia/Kolkata

const makeReminder = async () => {
  const { user } = await db.makeUser();
  const medicine = await Medicine.create({ user: user._id, name: 'Aspirin', dosage: '75 mg', type: 'tablet' });
  return Reminder.create({
    user: user._id, medicine: medicine._id, title: 'Morning', time: formatTime(DUE, 'Asia/Kolkata'),
    notificationMethod: 'email'
  });
};

describe('a server that was asleep or restarting at the due minute', () => {
  test('delivers the reminder when it wakes a few minutes late, exactly once', async () => {
    const reminder = await makeReminder();

    // the server was down at 08:30 and is back at 08:34
    expect(await tick(io, new Date(DUE.getTime() + 4 * MIN))).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);

    // later ticks do not send it again
    for (const later of [5, 6, 9, 10, 11]) {
      expect(await tick(io, new Date(DUE.getTime() + later * MIN))).toBe(0);
    }
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect((await Reminder.findById(reminder._id)).lastTriggered.getTime()).toBe(DUE.getTime() + 4 * MIN);
  });

  test('skips a reminder that is more than 10 minutes old', async () => {
    const reminder = await makeReminder();
    expect(await tick(io, new Date(DUE.getTime() + 11 * MIN))).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
    expect((await Reminder.findById(reminder._id)).lastTriggered).toBeUndefined();
  });

  test('an on-time reminder is still sent once on the normal schedule', async () => {
    await makeReminder();
    expect(await tick(io, DUE)).toBe(1);
    expect(await tick(io, new Date(DUE.getTime() + MIN))).toBe(0);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
