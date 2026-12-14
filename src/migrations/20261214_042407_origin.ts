import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-d1-sqlite'

/**
 * `origin`: what created a moderated record (src/lib/changeSets.ts). Additive
 * (new nullable columns), then filled in from the change sets that used to
 * do this job: the record's own if it still names a Tell the wiki
 * submission, an import or a photo batch, otherwise its first version's
 * (an edit since replaced the record's change set, which is the bug this
 * fixes), and every version gets its record's origin.
 */
const TABLES = ['people', 'parent_links', 'partnerships', 'articles', 'entries']
const named = (column: string) => `(${column} LIKE 'tell-%' OR ${column} LIKE 'import-%' OR ${column} LIKE 'photos-%')`

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`people\` ADD \`origin\` text;`)
  await db.run(sql`CREATE INDEX \`people_origin_idx\` ON \`people\` (\`origin\`);`)
  await db.run(sql`ALTER TABLE \`_people_v\` ADD \`version_origin\` text;`)
  await db.run(sql`CREATE INDEX \`_people_v_version_version_origin_idx\` ON \`_people_v\` (\`version_origin\`);`)
  await db.run(sql`ALTER TABLE \`parent_links\` ADD \`origin\` text;`)
  await db.run(sql`CREATE INDEX \`parent_links_origin_idx\` ON \`parent_links\` (\`origin\`);`)
  await db.run(sql`ALTER TABLE \`_parent_links_v\` ADD \`version_origin\` text;`)
  await db.run(sql`CREATE INDEX \`_parent_links_v_version_version_origin_idx\` ON \`_parent_links_v\` (\`version_origin\`);`)
  await db.run(sql`ALTER TABLE \`partnerships\` ADD \`origin\` text;`)
  await db.run(sql`CREATE INDEX \`partnerships_origin_idx\` ON \`partnerships\` (\`origin\`);`)
  await db.run(sql`ALTER TABLE \`_partnerships_v\` ADD \`version_origin\` text;`)
  await db.run(sql`CREATE INDEX \`_partnerships_v_version_version_origin_idx\` ON \`_partnerships_v\` (\`version_origin\`);`)
  await db.run(sql`ALTER TABLE \`articles\` ADD \`origin\` text;`)
  await db.run(sql`CREATE INDEX \`articles_origin_idx\` ON \`articles\` (\`origin\`);`)
  await db.run(sql`ALTER TABLE \`_articles_v\` ADD \`version_origin\` text;`)
  await db.run(sql`CREATE INDEX \`_articles_v_version_version_origin_idx\` ON \`_articles_v\` (\`version_origin\`);`)
  await db.run(sql`ALTER TABLE \`entries\` ADD \`origin\` text;`)
  await db.run(sql`CREATE INDEX \`entries_origin_idx\` ON \`entries\` (\`origin\`);`)
  await db.run(sql`ALTER TABLE \`_entries_v\` ADD \`version_origin\` text;`)
  await db.run(sql`CREATE INDEX \`_entries_v_version_version_origin_idx\` ON \`_entries_v\` (\`version_origin\`);`)

  // Hand-written backfill (table names come from the list above, not from input).
  for (const table of TABLES) {
    await db.run(sql.raw(`UPDATE \`${table}\` SET \`origin\` = \`change_set\` WHERE \`origin\` IS NULL AND ${named('`change_set`')}`))
    await db.run(
      sql.raw(`UPDATE \`${table}\` SET \`origin\` = (
        SELECT v.\`version_change_set\` FROM \`_${table}_v\` v
        WHERE v.\`parent_id\` = \`${table}\`.\`id\` ORDER BY v.\`created_at\` ASC, v.\`id\` ASC LIMIT 1
      ) WHERE \`origin\` IS NULL`),
    )
    // The first version may have been a plain review group: only origins count.
    await db.run(sql.raw(`UPDATE \`${table}\` SET \`origin\` = NULL WHERE \`origin\` IS NOT NULL AND NOT ${named('`origin`')}`))
    await db.run(
      sql.raw(`UPDATE \`_${table}_v\` SET \`version_origin\` = (
        SELECT r.\`origin\` FROM \`${table}\` r WHERE r.\`id\` = \`_${table}_v\`.\`parent_id\`
      ) WHERE \`version_origin\` IS NULL`),
    )
  }
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DROP INDEX \`people_origin_idx\`;`)
  await db.run(sql`ALTER TABLE \`people\` DROP COLUMN \`origin\`;`)
  await db.run(sql`DROP INDEX \`_people_v_version_version_origin_idx\`;`)
  await db.run(sql`ALTER TABLE \`_people_v\` DROP COLUMN \`version_origin\`;`)
  await db.run(sql`DROP INDEX \`parent_links_origin_idx\`;`)
  await db.run(sql`ALTER TABLE \`parent_links\` DROP COLUMN \`origin\`;`)
  await db.run(sql`DROP INDEX \`_parent_links_v_version_version_origin_idx\`;`)
  await db.run(sql`ALTER TABLE \`_parent_links_v\` DROP COLUMN \`version_origin\`;`)
  await db.run(sql`DROP INDEX \`partnerships_origin_idx\`;`)
  await db.run(sql`ALTER TABLE \`partnerships\` DROP COLUMN \`origin\`;`)
  await db.run(sql`DROP INDEX \`_partnerships_v_version_version_origin_idx\`;`)
  await db.run(sql`ALTER TABLE \`_partnerships_v\` DROP COLUMN \`version_origin\`;`)
  await db.run(sql`DROP INDEX \`articles_origin_idx\`;`)
  await db.run(sql`ALTER TABLE \`articles\` DROP COLUMN \`origin\`;`)
  await db.run(sql`DROP INDEX \`_articles_v_version_version_origin_idx\`;`)
  await db.run(sql`ALTER TABLE \`_articles_v\` DROP COLUMN \`version_origin\`;`)
  await db.run(sql`DROP INDEX \`entries_origin_idx\`;`)
  await db.run(sql`ALTER TABLE \`entries\` DROP COLUMN \`origin\`;`)
  await db.run(sql`DROP INDEX \`_entries_v_version_version_origin_idx\`;`)
  await db.run(sql`ALTER TABLE \`_entries_v\` DROP COLUMN \`version_origin\`;`)
}
