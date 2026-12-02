ALTER TABLE "RefreshToken" ADD COLUMN "sessionId" TEXT;
UPDATE "RefreshToken" SET "sessionId" = gen_random_uuid()::text WHERE "sessionId" IS NULL;
ALTER TABLE "RefreshToken" ALTER COLUMN "sessionId" SET NOT NULL;
CREATE UNIQUE INDEX "RefreshToken_sessionId_key" ON "RefreshToken"("sessionId");
