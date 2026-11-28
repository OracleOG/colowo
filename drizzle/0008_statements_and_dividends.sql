CREATE TYPE "public"."dividend_method" AS ENUM('pay_out', 'credit_savings');--> statement-breakpoint
CREATE TYPE "public"."dividend_run_status" AS ENUM('draft', 'posted', 'reversed');--> statement-breakpoint
ALTER TYPE "public"."savings_txn_type" ADD VALUE 'dividend';--> statement-breakpoint
CREATE TABLE "dividend_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"opening_kobo" bigint NOT NULL,
	"contributions_kobo" bigint NOT NULL,
	"closing_kobo" bigint NOT NULL,
	"earnings_kobo" bigint NOT NULL,
	"payout_kobo" bigint NOT NULL,
	"savings_txn_id" bigint
);
--> statement-breakpoint
CREATE TABLE "dividend_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"year" integer NOT NULL,
	"payout_percent" numeric(6, 3) NOT NULL,
	"method" "dividend_method" NOT NULL,
	"status" "dividend_run_status" DEFAULT 'draft' NOT NULL,
	"member_count" integer DEFAULT 0 NOT NULL,
	"total_earnings_kobo" bigint DEFAULT 0 NOT NULL,
	"total_payout_kobo" bigint DEFAULT 0 NOT NULL,
	"note" text,
	"created_by" bigint,
	"posted_by" bigint,
	"posted_at" timestamp with time zone,
	"reversed_by" bigint,
	"reversed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "savings_transactions" DROP CONSTRAINT "savings_sign_chk";--> statement-breakpoint
ALTER TABLE "savings_transactions" ADD COLUMN "dividend_run_id" bigint;--> statement-breakpoint
ALTER TABLE "dividend_lines" ADD CONSTRAINT "dividend_lines_run_id_dividend_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."dividend_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dividend_lines" ADD CONSTRAINT "dividend_lines_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dividend_lines" ADD CONSTRAINT "dividend_lines_savings_txn_id_savings_transactions_id_fk" FOREIGN KEY ("savings_txn_id") REFERENCES "public"."savings_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dividend_runs" ADD CONSTRAINT "dividend_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dividend_runs" ADD CONSTRAINT "dividend_runs_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dividend_runs" ADD CONSTRAINT "dividend_runs_reversed_by_users_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dividend_lines_run_member_uq" ON "dividend_lines" USING btree ("run_id","member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dividend_runs_year_posted_uq" ON "dividend_runs" USING btree ("year") WHERE status = 'posted';--> statement-breakpoint
ALTER TABLE "savings_transactions" ADD CONSTRAINT "savings_sign_chk" CHECK ((type::text not in ('contribution','dividend') or amount_kobo > 0) and (type <> 'withdrawal' or amount_kobo < 0));