import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, index, check } from 'drizzle-orm/sqlite-core';

export const studioRecords = sqliteTable('studio_records', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  state: text('state').notNull(),
  version: integer('version').notNull(),
  updated: integer('updated').notNull(),
  value: text('value').notNull(),
}, table => [
  index('studio_lookup').on(table.kind, table.state, table.updated),
  check('studio_expected_version', sql`${table.version} > 0`),
]);
