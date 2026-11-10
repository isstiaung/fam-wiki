import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`tell_submissions\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`title\` text,
  	\`status\` text DEFAULT 'reading' NOT NULL,
  	\`text\` text,
  	\`source_id\` integer,
  	\`told_by_id\` integer,
  	\`proposal\` text,
  	\`error\` text,
  	\`change_set\` text,
  	\`applied\` text,
  	\`created_by_id\` integer,
  	\`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	\`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
  	FOREIGN KEY (\`source_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE set null,
  	FOREIGN KEY (\`told_by_id\`) REFERENCES \`people\`(\`id\`) ON UPDATE no action ON DELETE set null,
  	FOREIGN KEY (\`created_by_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`tell_submissions_status_idx\` ON \`tell_submissions\` (\`status\`);`)
  await db.run(sql`CREATE INDEX \`tell_submissions_source_idx\` ON \`tell_submissions\` (\`source_id\`);`)
  await db.run(sql`CREATE INDEX \`tell_submissions_told_by_idx\` ON \`tell_submissions\` (\`told_by_id\`);`)
  await db.run(sql`CREATE INDEX \`tell_submissions_change_set_idx\` ON \`tell_submissions\` (\`change_set\`);`)
  await db.run(sql`CREATE INDEX \`tell_submissions_created_by_idx\` ON \`tell_submissions\` (\`created_by_id\`);`)
  await db.run(sql`CREATE INDEX \`tell_submissions_updated_at_idx\` ON \`tell_submissions\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`tell_submissions_created_at_idx\` ON \`tell_submissions\` (\`created_at\`);`)
  await db.run(sql`CREATE TABLE \`tell_submissions_rels\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`order\` integer,
  	\`parent_id\` integer NOT NULL,
  	\`path\` text NOT NULL,
  	\`people_id\` integer,
  	FOREIGN KEY (\`parent_id\`) REFERENCES \`tell_submissions\`(\`id\`) ON UPDATE no action ON DELETE cascade,
  	FOREIGN KEY (\`people_id\`) REFERENCES \`people\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`tell_submissions_rels_order_idx\` ON \`tell_submissions_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`tell_submissions_rels_parent_idx\` ON \`tell_submissions_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`tell_submissions_rels_path_idx\` ON \`tell_submissions_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`tell_submissions_rels_people_id_idx\` ON \`tell_submissions_rels\` (\`people_id\`);`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`tell_submissions_id\` integer REFERENCES tell_submissions(id);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_tell_submissions_id_idx\` ON \`payload_locked_documents_rels\` (\`tell_submissions_id\`);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // Hand-edited: drizzle generated a rebuild of payload_locked_documents_rels
  // here to drop tell_submissions_id (SQLite can't drop a column with a
  // foreign key). Rebuilds are unsafe on D1 (see tests/unit/migrations.spec.ts),
  // so leave the unused column in place and just clear it.
  await db.run(sql`DROP INDEX IF EXISTS \`payload_locked_documents_rels_tell_submissions_id_idx\`;`)
  await db.run(sql`UPDATE \`payload_locked_documents_rels\` SET \`tell_submissions_id\` = NULL;`)
  await db.run(sql`DROP TABLE \`tell_submissions_rels\`;`)
  await db.run(sql`DROP TABLE \`tell_submissions\`;`)
}
