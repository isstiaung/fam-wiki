import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`import_sources\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`name\` text NOT NULL,
  	\`sheet_url\` text,
  	\`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	\`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`import_sources_name_idx\` ON \`import_sources\` (\`name\`);`)
  await db.run(sql`CREATE INDEX \`import_sources_updated_at_idx\` ON \`import_sources\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`import_sources_created_at_idx\` ON \`import_sources\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`imports\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`change_set\` text NOT NULL,
  	\`source\` text,
  	\`status\` text DEFAULT 'applying' NOT NULL,
  	\`created_by_id\` integer,
  	\`created\` text,
  	\`changed\` text,
  	\`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	\`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	FOREIGN KEY (\`created_by_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`imports_change_set_idx\` ON \`imports\` (\`change_set\`);`)
  await db.run(sql`CREATE INDEX \`imports_created_by_idx\` ON \`imports\` (\`created_by_id\`);`)
  await db.run(sql`CREATE INDEX \`imports_updated_at_idx\` ON \`imports\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`imports_created_at_idx\` ON \`imports\` (\`created_at\`);`)
  await db.run(sql`ALTER TABLE \`people\` ADD \`import_source\` text;`)
  await db.run(sql`ALTER TABLE \`people\` ADD \`import_key\` text;`)
  await db.run(sql`ALTER TABLE \`people\` ADD \`imported_values\` text;`)
  await db.run(sql`CREATE INDEX \`people_import_source_idx\` ON \`people\` (\`import_source\`);`)
  await db.run(sql`ALTER TABLE \`_people_v\` ADD \`version_import_source\` text;`)
  await db.run(sql`ALTER TABLE \`_people_v\` ADD \`version_import_key\` text;`)
  await db.run(sql`ALTER TABLE \`_people_v\` ADD \`version_imported_values\` text;`)
  await db.run(sql`CREATE INDEX \`_people_v_version_version_import_source_idx\` ON \`_people_v\` (\`version_import_source\`);`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`import_sources_id\` integer REFERENCES import_sources(id);`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`imports_id\` integer REFERENCES imports(id);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_import_sources_id_idx\` ON \`payload_locked_documents_rels\` (\`import_sources_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_imports_id_idx\` ON \`payload_locked_documents_rels\` (\`imports_id\`);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // Hand-edited: drizzle generated a rebuild of payload_locked_documents_rels
  // here to drop its two new columns (SQLite can't drop a column with a
  // foreign key). Rebuilds are unsafe on D1 (see tests/unit/migrations.spec.ts),
  // so leave the unused columns in place and just clear them.
  await db.run(sql`DROP INDEX IF EXISTS \`payload_locked_documents_rels_import_sources_id_idx\`;`)
  await db.run(sql`DROP INDEX IF EXISTS \`payload_locked_documents_rels_imports_id_idx\`;`)
  await db.run(sql`UPDATE \`payload_locked_documents_rels\` SET \`import_sources_id\` = NULL, \`imports_id\` = NULL;`)
  await db.run(sql`DROP TABLE \`import_sources\`;`)
  await db.run(sql`DROP TABLE \`imports\`;`)
  await db.run(sql`DROP INDEX \`people_import_source_idx\`;`)
  await db.run(sql`ALTER TABLE \`people\` DROP COLUMN \`import_source\`;`)
  await db.run(sql`ALTER TABLE \`people\` DROP COLUMN \`import_key\`;`)
  await db.run(sql`ALTER TABLE \`people\` DROP COLUMN \`imported_values\`;`)
  await db.run(sql`DROP INDEX \`_people_v_version_version_import_source_idx\`;`)
  await db.run(sql`ALTER TABLE \`_people_v\` DROP COLUMN \`version_import_source\`;`)
  await db.run(sql`ALTER TABLE \`_people_v\` DROP COLUMN \`version_import_key\`;`)
  await db.run(sql`ALTER TABLE \`_people_v\` DROP COLUMN \`version_imported_values\`;`)
}
