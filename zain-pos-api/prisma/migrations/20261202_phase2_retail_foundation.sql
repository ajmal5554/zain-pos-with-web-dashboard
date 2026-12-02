-- Phase 2 Retail Data Foundation (Additive, Idempotent PostgreSQL Migration)
-- Safe to run multiple times via run-phase2-migration.js or psql against Supabase/Postgres DIRECT_URL or DATABASE_URL.

ALTER TABLE "ProductVariant"
  ADD COLUMN IF NOT EXISTS "is_prepared" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "is_tracked" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS "cost_confidence" TEXT NOT NULL DEFAULT 'CATALOGUE',
  ADD COLUMN IF NOT EXISTS "last_supplier_name" TEXT,
  ADD COLUMN IF NOT EXISTS "last_purchase_unit_cost" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "last_purchased_at" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "product_variant_garment_profiles" (
  "variant_id" TEXT NOT NULL PRIMARY KEY,
  "is_prepared" BOOLEAN NOT NULL DEFAULT FALSE,
  "brand" TEXT,
  "fabric" TEXT,
  "quality" TEXT,
  "pattern" TEXT,
  "sleeve" TEXT,
  "fit" TEXT,
  "collar" TEXT,
  "pocket" TEXT,
  "style_ref" TEXT,
  "formatted_description" TEXT,
  "metadata_json" TEXT,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_variant_garment_profiles_variant_id_fkey"
    FOREIGN KEY ("variant_id") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "suppliers" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "supplier_key" TEXT NOT NULL UNIQUE,
  "phone" TEXT,
  "gstin" TEXT,
  "payment_terms" TEXT,
  "lead_time_days" INTEGER,
  "moq" INTEGER,
  "notes" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "purchase_invoice_summaries" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "supplier_id" TEXT,
  "supplier_name" TEXT NOT NULL,
  "invoice_number" TEXT NOT NULL,
  "invoice_date" TEXT NOT NULL,
  "batch_name" TEXT,
  "discount_paise" INTEGER NOT NULL DEFAULT 0,
  "charges_paise" INTEGER NOT NULL DEFAULT 0,
  "total_paise" INTEGER NOT NULL,
  "paid_paise" INTEGER NOT NULL DEFAULT 0,
  "due_paise" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "line_count" INTEGER NOT NULL DEFAULT 0,
  "total_units" INTEGER NOT NULL DEFAULT 0,
  "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "purchase_invoice_summaries_supplier_id_fkey"
    FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "purchase_invoice_summaries_supplier_name_idx" ON "purchase_invoice_summaries"("supplier_name");
CREATE INDEX IF NOT EXISTS "purchase_invoice_summaries_invoice_date_idx" ON "purchase_invoice_summaries"("invoice_date");

CREATE TABLE IF NOT EXISTS "purchase_line_summaries" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "purchase_id" TEXT NOT NULL,
  "variant_id" TEXT NOT NULL,
  "product_name" TEXT NOT NULL,
  "barcode" TEXT NOT NULL,
  "size" TEXT,
  "quantity" INTEGER NOT NULL,
  "unit_cost_paise" INTEGER NOT NULL,
  "landed_total_paise" INTEGER NOT NULL,
  "landed_unit_cost_paise" INTEGER NOT NULL,
  "selling_price_paise" INTEGER NOT NULL,
  "mrp_paise" INTEGER NOT NULL,
  "hsn" TEXT,
  CONSTRAINT "purchase_line_summaries_purchase_id_fkey"
    FOREIGN KEY ("purchase_id") REFERENCES "purchase_invoice_summaries"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "purchase_line_summaries_purchase_id_idx" ON "purchase_line_summaries"("purchase_id");
CREATE INDEX IF NOT EXISTS "purchase_line_summaries_variant_id_idx" ON "purchase_line_summaries"("variant_id");

CREATE TABLE IF NOT EXISTS "shop_expense_summaries" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "expense_date" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "amount_paise" INTEGER NOT NULL,
  "note" TEXT NOT NULL,
  "payment_source" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "shop_expense_summaries_expense_date_idx" ON "shop_expense_summaries"("expense_date");
CREATE INDEX IF NOT EXISTS "shop_expense_summaries_status_idx" ON "shop_expense_summaries"("status");

CREATE TABLE IF NOT EXISTS "credit_note_summaries" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "customer_name" TEXT,
  "customer_phone_masked" TEXT,
  "original_bill_no" TEXT,
  "amount_paise" INTEGER NOT NULL,
  "remaining_paise" INTEGER NOT NULL,
  "reason" TEXT,
  "status" TEXT NOT NULL,
  "created_at" TEXT NOT NULL,
  "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "credit_note_summaries_status_idx" ON "credit_note_summaries"("status");
