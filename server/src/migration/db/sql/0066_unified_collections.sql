PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `collection` (
	`uuid` text PRIMARY KEY NOT NULL,
	`created_at` integer,
	`updated_at` integer,
	`name` text NOT NULL,
	`kind` text DEFAULT 'manual' NOT NULL,
	`query` text,
	`keywords` text,
	`search_fields` text,
	`last_synced_at` integer,
	`stream_selection_profile_id` text,
	FOREIGN KEY (`stream_selection_profile_id`) REFERENCES `stream_selection_profiles`(`uuid`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `collection_content` (
	`collection_uuid` text NOT NULL,
	`index` integer NOT NULL,
	`program_uuid` text NOT NULL,
	PRIMARY KEY(`collection_uuid`, `program_uuid`),
	FOREIGN KEY (`collection_uuid`) REFERENCES `collection`(`uuid`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`program_uuid`) REFERENCES `program`(`uuid`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `collection_content_program_uuid_idx` ON `collection_content` (`program_uuid`);--> statement-breakpoint
CREATE TABLE `channel_filler` (
	`uuid` text PRIMARY KEY NOT NULL,
	`channel_uuid` text NOT NULL,
	`collection_uuid` text,
	`custom_show_uuid` text,
	`cooldown` integer NOT NULL,
	`weight` integer NOT NULL,
	FOREIGN KEY (`channel_uuid`) REFERENCES `channel`(`uuid`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`collection_uuid`) REFERENCES `collection`(`uuid`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`custom_show_uuid`) REFERENCES `custom_show`(`uuid`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "channel_filler_single_source_check" CHECK(("channel_filler"."collection_uuid" IS NOT NULL) != ("channel_filler"."custom_show_uuid" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `channel_filler_channel_collection_unique_idx` ON `channel_filler` (`channel_uuid`,`collection_uuid`) WHERE "channel_filler"."collection_uuid" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `channel_filler_channel_custom_show_unique_idx` ON `channel_filler` (`channel_uuid`,`custom_show_uuid`) WHERE "channel_filler"."custom_show_uuid" IS NOT NULL;--> statement-breakpoint
INSERT INTO `collection` (`uuid`, `created_at`, `updated_at`, `name`, `kind`, `query`, `keywords`, `search_fields`, `last_synced_at`, `stream_selection_profile_id`)
SELECT `uuid`, `created_at`, `updated_at`, `name`, 'manual', NULL, NULL, NULL, NULL, `stream_selection_profile_id` FROM `filler_show`;--> statement-breakpoint
INSERT INTO `collection` (`uuid`, `created_at`, `updated_at`, `name`, `kind`, `query`, `keywords`, `search_fields`, `last_synced_at`, `stream_selection_profile_id`)
SELECT `uuid`, NULL, NULL, `name`, 'smart', `query`, `keywords`, `search_fields`, NULL, NULL FROM `smart_collection`;--> statement-breakpoint
INSERT INTO `collection_content` (`collection_uuid`, `index`, `program_uuid`)
SELECT `filler_show_uuid`, `index`, `program_uuid` FROM `filler_show_content`
WHERE `filler_show_uuid` IN (SELECT `uuid` FROM `collection`)
	AND `program_uuid` IN (SELECT `uuid` FROM `program`);--> statement-breakpoint
INSERT INTO `channel_filler` (`uuid`, `channel_uuid`, `collection_uuid`, `custom_show_uuid`, `cooldown`, `weight`)
SELECT
	lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
	`channel_uuid`,
	`filler_show_uuid`,
	NULL,
	`cooldown`,
	`weight`
FROM `channel_filler_show`
WHERE `channel_uuid` IN (SELECT `uuid` FROM `channel`)
	AND `filler_show_uuid` IN (SELECT `uuid` FROM `collection`);--> statement-breakpoint
CREATE TABLE `__new_program_play_history` (
	`uuid` text PRIMARY KEY NOT NULL,
	`program_uuid` text NOT NULL,
	`channel_uuid` text NOT NULL,
	`played_at` integer NOT NULL,
	`played_duration` integer,
	`created_at` integer NOT NULL,
	`filler_list_id` text,
	`filler_custom_show_id` text,
	FOREIGN KEY (`program_uuid`) REFERENCES `program`(`uuid`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`channel_uuid`) REFERENCES `channel`(`uuid`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`filler_list_id`) REFERENCES `collection`(`uuid`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`filler_custom_show_id`) REFERENCES `custom_show`(`uuid`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_program_play_history`("uuid", "program_uuid", "channel_uuid", "played_at", "played_duration", "created_at", "filler_list_id", "filler_custom_show_id") SELECT "uuid", "program_uuid", "channel_uuid", "played_at", "played_duration", "created_at", "filler_list_id", NULL FROM `program_play_history`;--> statement-breakpoint
DROP TABLE `program_play_history`;--> statement-breakpoint
ALTER TABLE `__new_program_play_history` RENAME TO `program_play_history`;--> statement-breakpoint
CREATE INDEX `program_play_history_program_uuid_index` ON `program_play_history` (`program_uuid`);--> statement-breakpoint
CREATE INDEX `program_play_history_channel_uuid_index` ON `program_play_history` (`channel_uuid`,`program_uuid`,`filler_list_id`);--> statement-breakpoint
CREATE INDEX `program_play_history_played_at_index` ON `program_play_history` (`played_at`);--> statement-breakpoint
CREATE INDEX `program_play_history_channel_played_at_index` ON `program_play_history` (`channel_uuid`,`played_at`);--> statement-breakpoint
DROP TABLE `channel_filler_show`;--> statement-breakpoint
DROP TABLE `filler_show_content`;--> statement-breakpoint
DROP TABLE `filler_show`;--> statement-breakpoint
DROP TABLE `smart_collection`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
