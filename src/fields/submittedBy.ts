import type { Field } from 'payload'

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
      // (see rejectDraft). Saving that version again, e.g. in the admin panel,
      // must not copy the marker onto the record: keep the record's own set.
      ({ value, originalDoc }) =>
        value === 'restored' ? ((originalDoc as { changeSet?: string } | undefined)?.changeSet ?? null) : value,
    ],
  },
}

/** Fields every moderated collection carries. */
export const moderationFields: Field[] = [submittedByField, changeSetField]
