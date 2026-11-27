import type { CollectionConfig } from 'payload'

import { adminOnly } from '@/access'

/**
 * A spreadsheet (or GEDCOM file) the family is imported from, by the name an
 * admin gave it. Keys in a sheet are only unique within it, so people carry
 * the name with their key (People.importSource). The Google Sheet link is
 * remembered here, so it's pasted once; admins can change it here too.
 */
export const ImportSources: CollectionConfig = {
  slug: 'import-sources',
  labels: { singular: 'Import source', plural: 'Import sources' },
  admin: {
    useAsTitle: 'name',
    defaultColumns: ['name', 'sheetUrl', 'updatedAt'],
    description: 'Sheets and GEDCOM files the family is imported from (see Import).',
  },
  access: {
    read: adminOnly,
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
      unique: true,
      // People carry the name, so a rename would make the next import a new sheet.
      access: { update: () => false },
      admin: { description: 'How the wiki recognises this sheet when it is imported again. Can’t be changed later.' },
    },
    {
      name: 'sheetUrl',
      type: 'text',
      label: 'Google Sheet link',
      admin: { description: 'Shared (Viewer) with the wiki’s Google service account.' },
    },
  ],
}
