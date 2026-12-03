-- Phase 6 Security & Queue Idempotency Migration (Additive & Idempotent for Supabase/PostgreSQL)

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "token_version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "manager_directives"
  ADD COLUMN IF NOT EXISTS "operation_id" TEXT,
  ADD COLUMN IF NOT EXISTS "precondition_json" TEXT,
  ADD COLUMN IF NOT EXISTS "approved_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "expires_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "attempt_count" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS "manager_directives_operation_id_key"
  ON "manager_directives"("operation_id");

CREATE TABLE IF NOT EXISTS "oauth_token_jtis" (
  "jti" TEXT NOT NULL PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "oauth_token_jtis_expires_at_idx"
  ON "oauth_token_jtis"("expires_at");
