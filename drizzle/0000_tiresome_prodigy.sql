CREATE TABLE `studio_records` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`state` text NOT NULL,
	`version` integer NOT NULL,
	`updated` integer NOT NULL,
	`value` text NOT NULL,
	CONSTRAINT "studio_expected_version" CHECK("studio_records"."version" > 0)
);
--> statement-breakpoint
CREATE INDEX `studio_lookup` ON `studio_records` (`kind`,`state`,`updated`);