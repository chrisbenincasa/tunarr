DROP TABLE `channel_subtitle_preferences`;--> statement-breakpoint
DROP TABLE `custom_show_subtitle_preferences`;--> statement-breakpoint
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
	CONSTRAINT "channel_stream_mode_check" CHECK("__new_channel"."stream_mode" in ('hls', 'hls_slower', 'mpegts', 'hls_direct', 'hls_direct_v2'))
);
--> statement-breakpoint
INSERT INTO `__new_channel`("uuid", "created_at", "updated_at", "disable_filler_overlay", "duration", "filler_repeat_cooldown", "group_title", "guide_flex_title", "guide_minimum_duration", "icon", "name", "number", "offline", "start_time", "stealth", "stream_mode", "transcoding", "transcode_config_id", "watermark", "use_etv_next", "stream_selection_profile_id") SELECT "uuid", "created_at", "updated_at", "disable_filler_overlay", "duration", "filler_repeat_cooldown", "group_title", "guide_flex_title", "guide_minimum_duration", "icon", "name", "number", "offline", "start_time", "stealth", "stream_mode", "transcoding", "transcode_config_id", "watermark", "use_etv_next", "stream_selection_profile_id" FROM `channel`;--> statement-breakpoint
DROP TABLE `channel`;--> statement-breakpoint
ALTER TABLE `__new_channel` RENAME TO `channel`;--> statement-breakpoint
CREATE TABLE `__new_custom_show` (
	`uuid` text PRIMARY KEY NOT NULL,
	`created_at` integer,
	`updated_at` integer,
	`name` text NOT NULL,
	`sync_media_source_id` text,
	`sync_media_source_type` text,
	`sync_external_playlist_id` text,
	`last_synced_at` integer,
	`stream_selection_profile_id` text,
	FOREIGN KEY (`sync_media_source_id`) REFERENCES `media_source`(`uuid`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`stream_selection_profile_id`) REFERENCES `stream_selection_profiles`(`uuid`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_custom_show`("uuid", "created_at", "updated_at", "name", "sync_media_source_id", "sync_media_source_type", "sync_external_playlist_id", "last_synced_at", "stream_selection_profile_id") SELECT "uuid", "created_at", "updated_at", "name", "sync_media_source_id", "sync_media_source_type", "sync_external_playlist_id", "last_synced_at", "stream_selection_profile_id" FROM `custom_show`;--> statement-breakpoint
DROP TABLE `custom_show`;--> statement-breakpoint
ALTER TABLE `__new_custom_show` RENAME TO `custom_show`;--> statement-breakpoint
CREATE TABLE `__new_filler_show` (
	`uuid` text PRIMARY KEY NOT NULL,
	`created_at` integer,
	`updated_at` integer,
	`name` text NOT NULL,
	`stream_selection_profile_id` text,
	FOREIGN KEY (`stream_selection_profile_id`) REFERENCES `stream_selection_profiles`(`uuid`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_filler_show`("uuid", "created_at", "updated_at", "name", "stream_selection_profile_id") SELECT "uuid", "created_at", "updated_at", "name", "stream_selection_profile_id" FROM `filler_show`;--> statement-breakpoint
DROP TABLE `filler_show`;--> statement-breakpoint
ALTER TABLE `__new_filler_show` RENAME TO `filler_show`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `channel_number_unique` ON `channel` (`number`);
