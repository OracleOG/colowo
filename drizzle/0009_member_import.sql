CREATE TABLE "member_import_batches" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"file_id" bigint NOT NULL,
	"file_name" text NOT NULL,
	"status" "repayment_batch_status" DEFAULT 'in_review' NOT NULL,
	"created_count" integer DEFAULT 0 NOT NULL,
	"uploaded_by" bigint,
	"committed_by" bigint,
	"committed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_import_rows" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"batch_id" bigint NOT NULL,
	"row_number" integer NOT NULL,
	"values" jsonb NOT NULL,
	"status" "import_row_status" NOT NULL,
	"message" text,
	"member_id" bigint
);
--> statement-breakpoint
ALTER TABLE "member_import_batches" ADD CONSTRAINT "member_import_batches_file_id_stored_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."stored_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_import_batches" ADD CONSTRAINT "member_import_batches_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_import_batches" ADD CONSTRAINT "member_import_batches_committed_by_users_id_fk" FOREIGN KEY ("committed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_import_rows" ADD CONSTRAINT "member_import_rows_batch_id_member_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."member_import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_import_rows" ADD CONSTRAINT "member_import_rows_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_import_rows_batch_idx" ON "member_import_rows" USING btree ("batch_id");