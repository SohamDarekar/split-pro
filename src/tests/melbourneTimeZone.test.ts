import { RecurrenceInterval } from '@prisma/client';

import { computeNextDueDate, daysUntil, isBillReminderHour } from '~/lib/billReminder';
import { getNextRecurrenceDate } from '~/server/api/services/recurrenceScheduleService';

jest.mock('~/server/db', () => ({ db: {} }));

const ZONE = 'Australia/Melbourne';

// Clocks go back an hour on Sunday 5 April 2026 (UTC+11 to UTC+10), so that day has 25 hours.
// They go forward an hour on Sunday 4 October 2026 (UTC+10 to UTC+11), so that day has 23 hours.
describe('Melbourne daylight saving changes', () => {
  describe('daysUntil', () => {
    it.each([
      ['just before midnight, the day before', '2026-07-14T13:59:59Z', 1],
      ['at midnight', '2026-07-14T14:00:00Z', 0],
      ['just before the next midnight', '2026-07-15T13:59:59Z', 0],
      ['at the next midnight', '2026-07-15T14:00:00Z', -1],
    ])('should change day at Melbourne midnight: %s', (_, now, expected) => {
      const due = new Date('2026-07-14T14:00:00Z');
      expect(daysUntil(due, new Date(now), ZONE)).toBe(expected);
    });

    it.each([
      ['25-hour day in April', '2026-04-05T14:00:00Z', '2026-04-04T13:00:00Z'],
      ['23-hour day in October', '2026-10-04T13:00:00Z', '2026-10-03T14:00:00Z'],
    ])('should count one day across the %s', (_, due, startOfChangeDay) => {
      const start = new Date(startOfChangeDay).getTime();
      expect(daysUntil(new Date(due), new Date(start - 1), ZONE)).toBe(2);
      expect(daysUntil(new Date(due), new Date(start), ZONE)).toBe(1);
      expect(daysUntil(new Date(due), new Date(new Date(due).getTime() - 1), ZONE)).toBe(1);
      expect(daysUntil(new Date(due), new Date(due), ZONE)).toBe(0);
    });
  });

  describe('computeNextDueDate', () => {
    const { MONTHLY, QUARTERLY, HALF_YEARLY, YEARLY, CUSTOM } = RecurrenceInterval;
    it.each([
      ['1 Apr to 1 May', MONTHLY, null, '2026-03-31T13:00:00Z', '2026-04-30T14:00:00Z'],
      ['1 Oct to 1 Nov', MONTHLY, null, '2026-09-30T14:00:00Z', '2026-10-31T13:00:00Z'],
      ['31 Aug to 30 Sep', MONTHLY, null, '2026-08-30T14:00:00Z', '2026-09-29T14:00:00Z'],
      ['1 Sep to 1 Dec', QUARTERLY, null, '2026-08-31T14:00:00Z', '2026-11-30T13:00:00Z'],
      ['1 Jan to 1 Jul', HALF_YEARLY, null, '2025-12-31T13:00:00Z', '2026-06-30T14:00:00Z'],
      ['4 Oct to 4 Oct', YEARLY, null, '2026-10-03T14:00:00Z', '2027-10-03T13:00:00Z'],
      ['4 Apr to 6 Apr', CUSTOM, 2, '2026-04-03T13:00:00Z', '2026-04-05T14:00:00Z'],
      ['3 Oct to 5 Oct', CUSTOM, 2, '2026-10-02T14:00:00Z', '2026-10-04T13:00:00Z'],
    ])('should stay at Melbourne midnight from %s', (_, interval, days, from, expected) => {
      expect(computeNextDueDate(new Date(from), interval, days, ZONE)).toEqual(new Date(expected));
    });
  });

  it('should hold reminders until 9 am on both change days', () => {
    expect(isBillReminderHour(new Date('2026-04-04T22:59:59Z'), ZONE)).toBe(false);
    expect(isBillReminderHour(new Date('2026-04-04T23:00:00Z'), ZONE)).toBe(true);
    expect(isBillReminderHour(new Date('2026-10-03T21:59:59Z'), ZONE)).toBe(false);
    expect(isBillReminderHour(new Date('2026-10-03T22:00:00Z'), ZONE)).toBe(true);
  });

  describe('Recurring expense preview', () => {
    const runs = (schedule: string, from: string, count: number) =>
      Array.from({ length: count }).reduce<Date[]>(
        (dates) => [
          ...dates,
          getNextRecurrenceDate(schedule, ZONE, dates.at(-1) ?? new Date(from)),
        ],
        [],
      );

    it('should run once at every midnight around both changes', () => {
      expect(runs('0 0 * * *', '2026-04-04T00:00:00Z', 3)).toEqual(
        ['2026-04-04T13:00:00Z', '2026-04-05T14:00:00Z', '2026-04-06T14:00:00Z'].map(
          (date) => new Date(date),
        ),
      );
      expect(runs('0 0 * * *', '2026-10-03T00:00:00Z', 3)).toEqual(
        ['2026-10-03T14:00:00Z', '2026-10-04T13:00:00Z', '2026-10-05T13:00:00Z'].map(
          (date) => new Date(date),
        ),
      );
    });

    it('should keep a monthly rule on the 1st', () => {
      expect(runs('0 0 1 * *', '2026-03-31T14:00:00Z', 1)).toEqual([
        new Date('2026-04-30T14:00:00Z'),
      ]);
      expect(runs('0 0 1 * *', '2026-10-01T00:00:00Z', 1)).toEqual([
        new Date('2026-10-31T13:00:00Z'),
      ]);
    });
  });
});
