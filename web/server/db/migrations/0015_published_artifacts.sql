CREATE TABLE "published_artifacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"user_id" uuid NOT NULL,
	"chat_id" uuid,
	"artifact_key" text NOT NULL,
	"kind" text NOT NULL,
	"language" text DEFAULT '' NOT NULL,
	"title" text NOT NULL,
	"code" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "published_artifacts" ADD CONSTRAINT "published_artifacts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "published_artifacts" ADD CONSTRAINT "published_artifacts_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "published_artifacts_token_idx" ON "published_artifacts" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "published_artifacts_chat_key_idx" ON "published_artifacts" USING btree ("chat_id","artifact_key");--> statement-breakpoint
CREATE INDEX "published_artifacts_user_idx" ON "published_artifacts" USING btree ("user_id");