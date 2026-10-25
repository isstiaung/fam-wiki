import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`people\` ADD \`change_set\` text;`)
  await db.run(sql`CREATE INDEX \`people_change_set_idx\` ON \`people\` (\`change_set\`);`)
  await db.run(sql`ALTER TABLE \`_people_v\` ADD \`version_change_set\` text;`)
  await db.run(sql`CREATE INDEX \`_people_v_version_version_change_set_idx\` ON \`_people_v\` (\`version_change_set\`);`)
  await db.run(sql`ALTER TABLE \`parent_links\` ADD \`change_set\` text;`)
  await db.run(sql`CREATE INDEX \`parent_links_change_set_idx\` ON \`parent_links\` (\`change_set\`);`)
  await db.run(sql`ALTER TABLE \`_parent_links_v\` ADD \`version_change_set\` text;`)
  await db.run(sql`CREATE INDEX \`_parent_links_v_version_version_change_set_idx\` ON \`_parent_links_v\` (\`version_change_set\`);`)
  await db.run(sql`ALTER TABLE \`partnerships\` ADD \`change_set\` text;`)
  await db.run(sql`CREATE INDEX \`partnerships_change_set_idx\` ON \`partnerships\` (\`change_set\`);`)
  await db.run(sql`ALTER TABLE \`_partnerships_v\` ADD \`version_change_set\` text;`)
  await db.run(sql`CREATE INDEX \`_partnerships_v_version_version_change_set_idx\` ON \`_partnerships_v\` (\`version_change_set\`);`)
  await db.run(sql`ALTER TABLE \`articles\` ADD \`change_set\` text;`)
  await db.run(sql`CREATE INDEX \`articles_change_set_idx\` ON \`articles\` (\`change_set\`);`)
  await db.run(sql`ALTER TABLE \`_articles_v\` ADD \`version_change_set\` text;`)
  await db.run(sql`CREATE INDEX \`_articles_v_version_version_change_set_idx\` ON \`_articles_v\` (\`version_change_set\`);`)
  await db.run(sql`ALTER TABLE \`entries\` ADD \`change_set\` text;`)
  await db.run(sql`CREATE INDEX \`entries_change_set_idx\` ON \`entries\` (\`change_set\`);`)
  await db.run(sql`ALTER TABLE \`_entries_v\` ADD \`version_change_set\` text;`)
  await db.run(sql`CREATE INDEX \`_entries_v_version_version_change_set_idx\` ON \`_entries_v\` (\`version_change_set\`);`)
  await db.run(sql`ALTER TABLE \`users\` ADD \`requested_person_id\` integer REFERENCES people(id);`)
  await db.run(sql`CREATE INDEX \`users_requested_person_idx\` ON \`users\` (\`requested_person_id\`);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // Hand-edited: drizzle generated a rebuild of `users` here to drop
  // requested_person_id (SQLite can't drop a column with a foreign key). On D1
  // that rebuild nulls every reference to users, so leave the unused column in
  // place and just clear it. See tests/unit/migrations.spec.ts.
  await db.run(sql`DROP INDEX IF EXISTS \`users_requested_person_idx\`;`)
  await db.run(sql`UPDATE \`users\` SET \`requested_person_id\` = NULL;`)
  await db.run(sql`DROP INDEX \`people_change_set_idx\`;`)
  await db.run(sql`ALTER TABLE \`people\` DROP COLUMN \`change_set\`;`)
  await db.run(sql`DROP INDEX \`_people_v_version_version_change_set_idx\`;`)
  await db.run(sql`ALTER TABLE \`_people_v\` DROP COLUMN \`version_change_set\`;`)
  await db.run(sql`DROP INDEX \`parent_links_change_set_idx\`;`)
  await db.run(sql`ALTER TABLE \`parent_links\` DROP COLUMN \`change_set\`;`)
  await db.run(sql`DROP INDEX \`_parent_links_v_version_version_change_set_idx\`;`)
  await db.run(sql`ALTER TABLE \`_parent_links_v\` DROP COLUMN \`version_change_set\`;`)
  await db.run(sql`DROP INDEX \`partnerships_change_set_idx\`;`)
  await db.run(sql`ALTER TABLE \`partnerships\` DROP COLUMN \`change_set\`;`)
  await db.run(sql`DROP INDEX \`_partnerships_v_version_version_change_set_idx\`;`)
  await db.run(sql`ALTER TABLE \`_partnerships_v\` DROP COLUMN \`version_change_set\`;`)
  await db.run(sql`DROP INDEX \`articles_change_set_idx\`;`)
  await db.run(sql`ALTER TABLE \`articles\` DROP COLUMN \`change_set\`;`)
  await db.run(sql`DROP INDEX \`_articles_v_version_version_change_set_idx\`;`)
  await db.run(sql`ALTER TABLE \`_articles_v\` DROP COLUMN \`version_change_set\`;`)
  await db.run(sql`DROP INDEX \`entries_change_set_idx\`;`)
  await db.run(sql`ALTER TABLE \`entries\` DROP COLUMN \`change_set\`;`)
  await db.run(sql`DROP INDEX \`_entries_v_version_version_change_set_idx\`;`)
  await db.run(sql`ALTER TABLE \`_entries_v\` DROP COLUMN \`version_change_set\`;`)
}
