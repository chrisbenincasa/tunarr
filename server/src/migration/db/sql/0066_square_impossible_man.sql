PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_channel` (
	`uuid` text PRIMARY KEY NOT NULL,
	`created_at` integer,
	`updated_at` integer,
	`disable_filler_overlay` integer DEFAULT false,
	`duration` integer NOT NULL,
	`filler_repeat_cooldown` integer,
	`group_title` text,
	`guide_flex_title` text,
	`guide_minimum_duration` integer NOT NULL,
	`icon` text NOT NULL,
	`name` text NOT NULL,
	`number` integer NOT NULL,
	`sub_number` integer,
	`offline` text NOT NULL,
	`start_time` integer NOT NULL,
	`stealth` integer DEFAULT false,
	`stream_mode` text DEFAULT 'hls' NOT NULL,
	`transcoding` text,
	`transcode_config_id` text NOT NULL,
	`watermark` text,
	`use_etv_next` integer DEFAULT false,
	`stream_selection_profile_id` text,
	FOREIGN KEY (`stream_selection_profile_id`) REFERENCES `stream_selection_profiles`(`uuid`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "channel_sub_number_check" CHECK("__new_channel"."sub_number" IS NULL OR "__new_channel"."sub_number" >= 1),
	CONSTRAINT "channel_stream_mode_check" CHECK("__new_channel"."stream_mode" in ('hls', 'hls_slower', 'mpegts', 'hls_direct', 'hls_direct_v2'))
);
--> statement-breakpoint
INSERT INTO `__new_channel`("uuid", "created_at", "updated_at", "disable_filler_overlay", "duration", "filler_repeat_cooldown", "group_title", "guide_flex_title", "guide_minimum_duration", "icon", "name", "number", "sub_number", "offline", "start_time", "stealth", "stream_mode", "transcoding", "transcode_config_id", "watermark", "use_etv_next", "stream_selection_profile_id") SELECT "uuid", "created_at", "updated_at", "disable_filler_overlay", "duration", "filler_repeat_cooldown", "group_title", "guide_flex_title", "guide_minimum_duration", "icon", "name", "number", NULL, "offline", "start_time", "stealth", "stream_mode", "transcoding", "transcode_config_id", "watermark", "use_etv_next", "stream_selection_profile_id" FROM `channel`;--> statement-breakpoint
DROP TABLE `channel`;--> statement-breakpoint
ALTER TABLE `__new_channel` RENAME TO `channel`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `channel_number_plain_unique` ON `channel` (`number`) WHERE "channel"."sub_number" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `channel_number_sub_unique` ON `channel` (`number`,`sub_number`) WHERE "channel"."sub_number" IS NOT NULL;