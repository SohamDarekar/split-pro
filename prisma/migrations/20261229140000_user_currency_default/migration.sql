-- The schema has said AUD for a while, but the database still said USD, so `prisma migrate dev`
-- asked for a new migration. Nobody's saved currency changes.
ALTER TABLE "User" ALTER COLUMN "currency" SET DEFAULT 'AUD';
