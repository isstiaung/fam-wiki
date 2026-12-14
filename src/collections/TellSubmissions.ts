import type { CollectionConfig } from 'payload'

import { adminOnly } from '@/access'

/**
 * One "Tell the wiki" submission: what an admin gave Claude (pasted text, a
 * scanned document or a voice note), Claude's proposal, and what applying it
 * changed, so every record it created can be traced back to its source and
 * the whole submission undone. Admins only, like the feature.
 */
export const TellSubmissions: CollectionConfig = {
  slug: 'tell-submissions',
  labels: { singular: 'Tell the wiki submission', plural: 'Tell the wiki submissions' },
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'status', 'createdBy', 'createdAt'],
    description: 'Notes, documents and voice notes read by Claude at /tell.',
  },
  access: {
    read: adminOnly,
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  fields: [
    { name: 'title', type: 'text', admin: { readOnly: true } },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'reading',
      index: true,
      options: [
        { label: 'Reading', value: 'reading' },
        { label: 'Ready for review', value: 'ready' },
        // The states and their moves are declared in src/lib/tell/status.ts (TELL).
        // Briefly, while an apply runs: stops a second click applying it twice.
        { label: 'Applying', value: 'applying' },
        { label: 'Failed', value: 'failed' },
        { label: 'Applied', value: 'applied' },
        // Briefly, while an undo runs; left behind if it stopped part-way (the page offers to finish it).
        { label: 'Undoing', value: 'undoing' },
        { label: 'Undone', value: 'undone' },
      ],
    },
    { name: 'text', type: 'textarea', admin: { description: 'Pasted notes or messages, as given.' } },
    {
      name: 'source',
      type: 'upload',
      relationTo: 'media',
      admin: { description: 'The scanned document, photo, PDF or voice note that was read.' },
    },
    { name: 'about', type: 'relationship', relationTo: 'people', hasMany: true },
    { name: 'toldBy', type: 'relationship', relationTo: 'people' },
    { name: 'proposal', type: 'json', admin: { description: 'What Claude proposed (AI-generated).' } },
    { name: 'error', type: 'text' },
    { name: 'changeSet', type: 'text', index: true, admin: { readOnly: true } },
    {
      name: 'applied',
      type: 'json',
      admin: { readOnly: true, description: 'What applying changed, for undo.' },
    },
    { name: 'createdBy', type: 'relationship', relationTo: 'users', admin: { readOnly: true } },
  ],
}
