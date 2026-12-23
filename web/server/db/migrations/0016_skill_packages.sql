CREATE TABLE "skill_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"skill_id" uuid NOT NULL,
	"path" text NOT NULL,
	"size" integer NOT NULL,
	"storage_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_files_path_unique" UNIQUE("skill_id","path")
);
--> statement-breakpoint
ALTER TABLE "prompts" ADD COLUMN "auto_load" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "skill_files" ADD CONSTRAINT "skill_files_skill_id_prompts_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."prompts"("id") ON DELETE cascade ON UPDATE no action;