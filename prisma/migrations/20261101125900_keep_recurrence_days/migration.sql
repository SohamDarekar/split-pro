-- Runs just before date_only_recurrence, which drops the hour of each recurring expense but keeps its
-- day. Until now browsers stored both in UTC, so midnight on the 15th in Melbourne was saved as 13:00
-- on the 14th and would have become the 14th. This moves the day to the one that was meant in
-- cron.timezone, while the hour is still known. In UTC it changes nothing.

-- One day field moved by one day, as a list. '$' is pg_cron's last day of the month.
CREATE FUNCTION pg_temp.move_days(field TEXT, shift INTEGER, first_day INTEGER, last_day INTEGER)
RETURNS TEXT AS $$
  WITH parts AS (
    SELECT split_part(part, '/', 1) AS base, nullif(split_part(part, '/', 2), '')::integer AS step
    FROM unnest(string_to_array(field, ',')) AS part
  ), days AS (
    SELECT generate_series(
      CASE WHEN base = '*' THEN first_day ELSE split_part(base, '-', 1)::integer END,
      CASE
        WHEN base LIKE '%-%' THEN split_part(base, '-', 2)::integer
        WHEN base = '*' OR step IS NOT NULL THEN last_day
        ELSE base::integer
      END,
      coalesce(step, 1)
    ) + shift AS day
    FROM parts WHERE base <> chr(36)
    UNION
    -- The day after the last is the 1st. A day earlier can't be written, so it stays the last.
    SELECT CASE WHEN shift = 1 THEN first_day ELSE last_day + 1 END FROM parts WHERE base = chr(36)
  ), wrapped AS (
    SELECT DISTINCT CASE
      WHEN last_day = 6 THEN (day + 7) % 7
      WHEN day > last_day AND shift = 1 THEN first_day
      WHEN day < first_day THEN last_day + 1
      ELSE day
    END AS day FROM days
  )
  SELECT CASE
    WHEN field = '*' THEN '*'
    WHEN last_day = 31 AND min(day) = 32 THEN chr(36)
    -- pg_cron doesn't accept '$' in a list
    ELSE array_to_string(array_agg(DISTINCT least(day, last_day) ORDER BY least(day, last_day)), ',')
  END FROM wrapped
$$ LANGUAGE sql;

DO $$
DECLARE
  zone TEXT := coalesce(current_setting('cron.timezone', true), 'UTC');
  zone_minutes INTEGER;
  rule RECORD;
  field TEXT[];
  shift INTEGER;
  crosses_month BOOLEAN;
  months TEXT;
BEGIN
  -- Already date-only, so there is no hour left to go by
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ExpenseRecurrence'
      AND column_name = 'lastOccurrenceDate'
  ) THEN
    RETURN;
  END IF;

  -- Summer time, whichever hemisphere. It isn't known in which season a rule was saved, and this keeps
  -- midnight, the default hour, on the right day for both.
  SELECT max(extract(epoch FROM (moment AT TIME ZONE zone) - (moment AT TIME ZONE 'UTC')) / 60)
  INTO zone_minutes
  FROM unnest(ARRAY['2026-01-01 00:00+00', '2026-07-01 00:00+00']::timestamptz[]) AS moment;

  FOR rule IN
    SELECT j.jobid, j.schedule FROM cron.job j
    JOIN "public"."ExpenseRecurrence" r ON r."jobId" = j.jobid
  LOOP
    field := regexp_split_to_array(trim(rule.schedule), '\s+');
    CONTINUE WHEN field[1] !~ '^\d+$' OR field[2] !~ '^\d+$'
      OR field[3] !~ '^[\d*,/$-]+$' OR field[5] !~ '^[\d*,/-]+$';
    shift := floor((field[2]::integer * 60 + field[1]::integer + zone_minutes) / 1440.0);
    CONTINUE WHEN shift = 0;

    IF field[3] <> '*' THEN
      crosses_month := CASE
        WHEN shift = 1 THEN field[3] LIKE '%' || chr(36) || '%' OR field[3] ~ '(^|,)31(,|$)'
        ELSE field[3] ~ '(^|,)1([,-]|$)'
      END;
      field[3] := pg_temp.move_days(field[3], shift, 1, 31);
      IF crosses_month AND field[4] ~ '^\d+(,\d+)*$' THEN
        SELECT string_agg(month::text, ',' ORDER BY month) INTO months
        FROM (
          SELECT (m::integer - 1 + shift + 12) % 12 + 1 AS month
          FROM unnest(string_to_array(field[4], ',')) AS m
        ) AS moved;
        field[4] := months;
      END IF;
    END IF;
    field[5] := pg_temp.move_days(field[5], shift, 0, 6);

    UPDATE cron.job SET schedule = array_to_string(field, ' ') WHERE jobid = rule.jobid;
  END LOOP;
END;
$$;

DROP FUNCTION pg_temp.move_days(TEXT, INTEGER, INTEGER, INTEGER);
