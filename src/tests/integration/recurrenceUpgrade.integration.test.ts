import { readFileSync } from 'node:fs';

import { splitSqlStatements } from '~/migrations/splitSqlStatements';

import { db } from './database';

const readMigration = (name: string, zone: string) =>
  splitSqlStatements(
    readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8').replaceAll(
      // The real setting needs a restart of PostgreSQL
      "current_setting('cron.timezone', true)",
      `'${zone}'`,
    ),
  );

class Undo extends Error {}

/** What saved schedules become after both migrations, on a database from before them. */
const upgrade = async (schedules: string[], zone: string) => {
  let result: string[] = [];
  await db
    .$transaction(async (tx) => {
      await tx.$executeRaw`ALTER TABLE "ExpenseRecurrence" DROP COLUMN "lastOccurrenceDate"`;
      await schedules.reduce(async (previous, schedule, index) => {
        await previous;
        await tx.$executeRaw`
          INSERT INTO "ExpenseRecurrence" ("jobId")
          SELECT cron.schedule(${`upgrade-${index}`}, ${schedule}, 'SELECT 1')`;
      }, Promise.resolve());
      const statements = [
        '20261101125900_keep_recurrence_days',
        '20261101130000_date_only_recurrence',
      ];
      await statements
        .flatMap((name) => readMigration(name, zone))
        .reduce(async (previous, statement) => {
          await previous;
          await tx.$executeRawUnsafe(statement);
        }, Promise.resolve());
      const jobs = await tx.$queryRaw<{ schedule: string }[]>`
        SELECT j.schedule FROM cron.job j JOIN "ExpenseRecurrence" r ON r."jobId" = j.jobid
        ORDER BY r.id`;
      result = jobs.map(({ schedule }) => schedule);
      throw new Undo();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Undo)) {
        throw error;
      }
    });
  return result;
};

describe('Upgrading recurring expenses saved by the old version', () => {
  // What the person chose in Melbourne, what the old version saved for it, and what it must become
  const saved = [
    ['daily', '0 13 * * *', '0 0 * * *'],
    ['the 15th', '0 13 14 * *', '0 0 15 * *'],
    ['the 15th, saved in winter', '0 14 14 * *', '0 0 15 * *'],
    ['the 15th at 9 am', '0 22 14 * *', '0 0 15 * *'],
    ['the 10th at 2.30 pm', '30 3 10 * *', '0 0 10 * *'],
    ['the 1st', '0 13 $ * *', '0 0 1 * *'],
    ['the 5th and 20th', '0 13 4,19 * *', '0 0 5,20 * *'],
    ['the 31st', '0 13 30 * *', '0 0 31 * *'],
    ['every fifth day', '0 13 */5 * *', '0 0 1,2,7,12,17,22,27 * *'],
    ['Mondays', '0 13 * * 0', '0 0 * * 1'],
    ['Sundays', '0 13 * * 6', '0 0 * * 0'],
    ['weekdays', '0 13 * * 0-4', '0 0 * * 1,2,3,4,5'],
    ['1 January', '0 13 $ 12 *', '0 0 1 1 *'],
    ['1 March', '0 13 $ 2 *', '0 0 1 3 *'],
    ['4 January', '0 13 3 1 *', '0 0 4 1 *'],
  ] as const;

  it('should keep the day that was chosen', async () => {
    const result = await upgrade(
      saved.map(([, schedule]) => schedule),
      'Australia/Melbourne',
    );
    expect(saved.map(([name], index) => [name, result[index]])).toEqual(
      saved.map(([name, , expected]) => [name, expected]),
    );
  });

  it('should move days back west of UTC, and not at all in UTC', async () => {
    // Chosen in New York for 9 pm on the 15th, the 31st, Sundays and 31 December
    const west = ['0 1 16 * *', '0 1 1 * *', '0 1 * * 1', '0 1 1 1 *'];
    expect(await upgrade(west, 'America/New_York')).toEqual([
      '0 0 15 * *',
      '0 0 $ * *',
      '0 0 * * 0',
      '0 0 $ 12 *',
    ]);
    expect(await upgrade(west, 'UTC')).toEqual(
      west.map((schedule) => schedule.replace('0 1', '0 0')),
    );
  });
});
