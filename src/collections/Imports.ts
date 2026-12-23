import type { CollectionConfig } from 'payload'

import { adminOnly } from '@/access'

/**
 * One spreadsheet or GEDCOM import: what it created and, for the people it
 * updated, what they were before, so it can be undone. Written a batch at a
 * time while the import runs (src/lib/import/apply.ts). Its states and
 * their moves are declared in src/lib/import/status.ts (IMPORT).
 */
export const Imports: CollectionConfig = {
  slug: 'imports',
  labels: { singular: 'Import', plural: 'Imports' },
  admin: { hidden: true, useAsTitle: 'changeSet' },
  access: {
    read: adminOnly,
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  fields: [
    { name: 'changeSet', type: 'text', required: true, unique: true, index: true },
    { name: 'source', type: 'text' },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'applying',
      options: [
        { label: 'Applying', value: 'applying' },
        { label: 'Done', value: 'done' },
        { label: 'Undoing', value: 'undoing' },
      ],
    },
    { name: 'createdBy', type: 'relationship', relationTo: 'users' },
    // Ids of the people, parent links and partnerships it created.
    { name: 'created', type: 'json' },
    // The people it updated: their fields as they were, and as it left them.
    { name: 'changed', type: 'json' },
  ],
}
