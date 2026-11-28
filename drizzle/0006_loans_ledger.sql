CREATE TYPE "public"."loan_account_status" AS ENUM('active', 'completed', 'written_off');--> statement-breakpoint
CREATE TYPE "public"."loan_txn_type" AS ENUM('disbursement', 'interest', 'repayment', 'adjustment', 'reversal', 'migrated_opening');--> statement-breakpoint
CREATE TYPE "public"."payout_batch_status" AS ENUM('open', 'committed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."payout_row_status" AS ENUM('unpaid', 'ready', 'error', 'paid');--> statement-breakpoint
CREATE TYPE "public"."repayment_batch_status" AS ENUM('in_review', 'committed', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."txn_source" ADD VALUE 'payout';--> statement-breakpoint
ALTER TYPE "public"."txn_source" ADD VALUE 'upload';--> statement-breakpoint
CREATE TABLE "loan_accounts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"member_id" bigint NOT NULL,
	"application_id" bigint NOT NULL,
	"offer_id" bigint NOT NULL,
	"loan_type" "loan_type" NOT NULL,
	"scheme_id" bigint,
	"principal_kobo" bigint NOT NULL,
	"interest_kobo" bigint NOT NULL,
	"total_kobo" bigint NOT NULL,
	"instalment_kobo" bigint NOT NULL,
	"tenure_months" integer NOT NULL,
	"first_repayment_period" text NOT NULL,
	"disbursed_on" date NOT NULL,
	"payout_row_id" bigint,
	"status" "loan_account_status" DEFAULT 'active' NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loan_accounts_application_id_unique" UNIQUE("application_id")
);
--> statement-breakpoint
CREATE TABLE "loan_transactions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"loan_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"period" text NOT NULL,
	"txn_date" date NOT NULL,
	"type" "loan_txn_type" NOT NULL,
	"amount_kobo" bigint NOT NULL,
	"source" "txn_source" NOT NULL,
	"import_batch_id" bigint,
	"import_row_id" bigint,
	"payout_row_id" bigint,
	"upload_row_id" bigint,
	"import_key" text,
	"reverses_id" bigint,
	"reference" text,
	"narration" text,
	"created_by" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loan_transactions_import_key_unique" UNIQUE("import_key"),
	CONSTRAINT "loan_transactions_reverses_id_unique" UNIQUE("reverses_id"),
	CONSTRAINT "loan_txn_period_chk" CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "loan_txn_nonzero_chk" CHECK (amount_kobo <> 0),
	CONSTRAINT "loan_txn_sign_chk" CHECK ((type not in ('disbursement','interest') or amount_kobo > 0) and (type <> 'repayment' or amount_kobo < 0)),
	CONSTRAINT "loan_txn_reversal_link_chk" CHECK ((type = 'reversal') = (reverses_id is not null))
);
--> statement-breakpoint
CREATE TABLE "payout_batches" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"scheme_id" bigint,
	"status" "payout_batch_status" DEFAULT 'open' NOT NULL,
	"uploaded_file_id" bigint,
	"created_by" bigint,
	"committed_by" bigint,
	"committed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payout_rows" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"batch_id" bigint NOT NULL,
	"application_id" bigint NOT NULL,
	"offer_id" bigint NOT NULL,
	"approved_kobo" bigint NOT NULL,
	"amount_paid_kobo" bigint,
	"paid_on" date,
	"reference" text,
	"status" "payout_row_status" DEFAULT 'unpaid' NOT NULL,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repayment_batches" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"file_id" bigint NOT NULL,
	"file_name" text NOT NULL,
	"file_hash" text NOT NULL,
	"status" "repayment_batch_status" DEFAULT 'in_review' NOT NULL,
	"uploaded_by" bigint,
	"committed_by" bigint,
	"committed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repayment_rows" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"batch_id" bigint NOT NULL,
	"row_number" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"member_ref" text,
	"loan_ref" text,
	"amount_kobo" bigint,
	"period" text,
	"paid_on" date,
	"reference" text,
	"member_id" bigint,
	"loan_id" bigint,
	"status" "import_row_status" NOT NULL,
	"message" text,
	"posted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "import_rows" ADD COLUMN "allocation" jsonb;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "bank_name" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "account_number" text;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "account_name" text;--> statement-breakpoint
ALTER TABLE "loan_accounts" ADD CONSTRAINT "loan_accounts_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_accounts" ADD CONSTRAINT "loan_accounts_application_id_loan_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."loan_applications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_accounts" ADD CONSTRAINT "loan_accounts_offer_id_loan_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."loan_offers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_accounts" ADD CONSTRAINT "loan_accounts_scheme_id_loan_schemes_id_fk" FOREIGN KEY ("scheme_id") REFERENCES "public"."loan_schemes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_accounts" ADD CONSTRAINT "loan_accounts_payout_row_id_payout_rows_id_fk" FOREIGN KEY ("payout_row_id") REFERENCES "public"."payout_rows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_loan_id_loan_accounts_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loan_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_import_batch_id_import_batches_id_fk" FOREIGN KEY ("import_batch_id") REFERENCES "public"."import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_import_row_id_import_rows_id_fk" FOREIGN KEY ("import_row_id") REFERENCES "public"."import_rows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_payout_row_id_payout_rows_id_fk" FOREIGN KEY ("payout_row_id") REFERENCES "public"."payout_rows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_reverses_id_loan_transactions_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."loan_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_scheme_id_loan_schemes_id_fk" FOREIGN KEY ("scheme_id") REFERENCES "public"."loan_schemes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_uploaded_file_id_stored_files_id_fk" FOREIGN KEY ("uploaded_file_id") REFERENCES "public"."stored_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_committed_by_users_id_fk" FOREIGN KEY ("committed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_rows" ADD CONSTRAINT "payout_rows_batch_id_payout_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."payout_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_rows" ADD CONSTRAINT "payout_rows_application_id_loan_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."loan_applications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_rows" ADD CONSTRAINT "payout_rows_offer_id_loan_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."loan_offers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repayment_batches" ADD CONSTRAINT "repayment_batches_file_id_stored_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."stored_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repayment_batches" ADD CONSTRAINT "repayment_batches_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repayment_batches" ADD CONSTRAINT "repayment_batches_committed_by_users_id_fk" FOREIGN KEY ("committed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repayment_rows" ADD CONSTRAINT "repayment_rows_batch_id_repayment_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."repayment_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repayment_rows" ADD CONSTRAINT "repayment_rows_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repayment_rows" ADD CONSTRAINT "repayment_rows_loan_id_loan_accounts_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loan_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "loan_accounts_member_idx" ON "loan_accounts" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "loan_accounts_status_idx" ON "loan_accounts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "loan_txn_loan_idx" ON "loan_transactions" USING btree ("loan_id","period");--> statement-breakpoint
CREATE INDEX "loan_txn_member_idx" ON "loan_transactions" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "payout_rows_batch_idx" ON "payout_rows" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "payout_rows_app_idx" ON "payout_rows" USING btree ("application_id");--> statement-breakpoint
CREATE UNIQUE INDEX "repayment_batches_hash_committed_uq" ON "repayment_batches" USING btree ("file_hash") WHERE status = 'committed';--> statement-breakpoint
CREATE INDEX "repayment_rows_batch_idx" ON "repayment_rows" USING btree ("batch_id");