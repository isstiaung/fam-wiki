import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`kinship_terms_overrides\` (
  	\`_order\` integer NOT NULL,
  	\`_parent_id\` integer NOT NULL,
  	\`id\` text PRIMARY KEY NOT NULL,
  	\`language\` text NOT NULL,
  	\`key\` text NOT NULL,
  	\`native\` text NOT NULL,
  	\`latin\` text,
  	FOREIGN KEY (\`_parent_id\`) REFERENCES \`kinship_terms\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`kinship_terms_overrides_order_idx\` ON \`kinship_terms_overrides\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`kinship_terms_overrides_parent_id_idx\` ON \`kinship_terms_overrides\` (\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`kinship_terms\` (
  	\`id\` integer PRIMARY KEY NOT NULL,
  	\`updated_at\` text,
  	\`created_at\` text
  );
  `)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP TABLE \`kinship_terms_overrides\`;`)
  await db.run(sql`DROP TABLE \`kinship_terms\`;`)
}
