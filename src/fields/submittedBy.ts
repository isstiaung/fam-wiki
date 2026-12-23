import type { Field } from 'payload'

import { isVersionMarker as isMarker, originOf } from '@/lib/changeSets'

/**
 * Who submitted the change waiting for review. Set from the signed-in user
 * whenever a draft is saved; publishing keeps it, so the version history and
 * the review queue show the author rather than the approving admin.
 */
export const submittedByField: Field = {
  name: 'submittedBy',
  type: 'relationship',
  relationTo: 'users',
  index: true,
  admin: { position: 'sidebar', readOnly: true },
  hooks: {
    beforeChange: [
      ({ value, req, siblingData }) =>
        req.user && siblingData?._status !== 'published' ? req.user.id : value,
    ],
  },
}

/**
 * Drafts submitted together — a new person and their parent links, or a
 * spreadsheet import — share a change set and are reviewed as one.
 */
export const changeSetField: Field = {
  name: 'changeSet',
  type: 'text',
  index: true,
  admin: {
    position: 'sidebar',
    readOnly: true,
    description: 'Changes submitted together are reviewed together.',
  },
  hooks: {
    beforeChange: [
      // 'restored' marks only the version saved when an edit was rejected
      // (see rejectDraft), 'merged' one saved by merging two people (see
      // src/lib/merge). Saving that version again, e.g. in the admin panel,
      // must not copy the marker onto the record: keep the record's own set.
      // Not originalDoc's: with drafts on, Payload starts every save from the
      // latest version, which is the one carrying the marker. So the record
      // itself is read from the main table.
      async ({ value, originalDoc, collection, req }) => {
        if (!isMarker(value)) return value
        const id = (originalDoc as { id?: number | string } | undefined)?.id
        if (!collection || id == null) return null
        const record = (await req.payload.db.findOne({ collection: collection.slug, where: { id: { equals: id } }, req })) as {
          changeSet?: string | null
        } | null
        const own = record?.changeSet ?? null
        return isMarker(own) ? null : own
      },
    ],
  },
}

/**
 * What created the record, for undo and traceability (src/lib/changeSets.ts):
 * a Tell the wiki submission, an import or a photo batch. Written once, when
 * the record is created, from its change set (or as given, e.g. by a
 * restore); every later save keeps the stored value, whatever it is sent,
 * since edits replace `changeSet` and must not lose where it came from.
 */
export const originField: Field = {
  name: 'origin',
  type: 'text',
  index: true,
  admin: {
    position: 'sidebar',
    readOnly: true,
    description: 'What created this record (a Tell the wiki submission, an import or a photo batch). Never changes.',
  },
  hooks: {
    beforeChange: [
      async ({ value, operation, originalDoc, siblingData, collection, req }) => {
        if (operation === 'create') return value ?? originOf(siblingData?.changeSet)
        // With drafts on, originalDoc is the latest version; the record's own row is the truth.
        const fromVersion = (originalDoc as { origin?: string | null } | undefined)?.origin
        if (fromVersion) return fromVersion
        const id = (originalDoc as { id?: number | string } | undefined)?.id
        if (!collection || id == null) return null
        const record = (await req.payload.db.findOne({ collection: collection.slug, where: { id: { equals: id } }, req })) as {
          origin?: string | null
        } | null
        return record?.origin ?? null
      },
    ],
  },
}

/** Fields every moderated collection carries. */
export const moderationFields: Field[] = [submittedByField, changeSetField, originField]
