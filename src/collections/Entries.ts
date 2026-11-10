import type { CollectionConfig } from 'payload'

import { adminOnly } from '@/access'
import { fuzzyDateField } from '@/fields/fuzzyDate'
import { moderationFields } from '@/fields/submittedBy'
import { referencedMedia } from '@/lib/uploads'

/**
 * News (current, dated when posted), memories (the past, dated when it
 * happened) and photos (one picture each, with who's in it, roughly when and
 * where; see src/lib/photos.ts). Photos are entries so they share drafts, the
 * review queue and the rule that files stay private until published.
 */
export const Entries: CollectionConfig = {
  slug: 'entries',
  labels: { singular: 'Entry', plural: 'News & memories' },
  admin: {
    useAsTitle: 'label',
    defaultColumns: ['label', 'type', 'subjects', 'submittedBy', '_status'],
  },
  versions: { drafts: true, maxPerDoc: 50 },
  // Members read through server-rendered pages, which apply the neutral view
  // and hide pending changes; the REST API is for admins only.
  access: {
    read: adminOnly,
    readVersions: adminOnly,
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  hooks: {
    beforeChange: [
      ({ data }) => {
        const text = data.title || data.body || ''
        data.label = text.length > 60 ? `${text.slice(0, 57)}…` : text || 'Untitled'
        return data
      },
    ],
    beforeDelete: [
      // Comments belong to their post; remove them so the delete can go through.
      async ({ id, req }) => {
        await req.payload.delete({ collection: 'comments', where: { entry: { equals: id } }, req })
      },
    ],
    afterDelete: [
      // Files uploaded with an entry go with it, unless something else uses
      // them (another post, a person's photo, a draft or older version).
      async ({ doc, req }) => {
        const ids = ((doc.media ?? []) as (number | { id: number })[]).map((ref) =>
          typeof ref === 'object' ? ref.id : ref,
        )
        const used = await referencedMedia(req.payload, ids)
        for (const id of ids) if (!used.has(id)) await req.payload.delete({ collection: 'media', id, req })
      },
    ],
  },
  fields: [
    { name: 'label', type: 'text', admin: { hidden: true } },
    {
      name: 'type',
      type: 'select',
      required: true,
      defaultValue: 'memory',
      index: true,
      options: [
        { label: 'Memory', value: 'memory' },
        { label: 'News', value: 'news' },
        { label: 'Photo', value: 'photo' },
      ],
    },
    { name: 'title', type: 'text' },
    {
      name: 'body',
      type: 'textarea',
      validate: (value: string | null | undefined, { siblingData }: { siblingData: unknown }) => {
        const media = (siblingData as { media?: unknown[] }).media
        return Boolean(value?.trim()) || Boolean(media?.length) || 'Add some words or a file.'
      },
    },
    {
      name: 'subjects',
      type: 'relationship',
      relationTo: 'people',
      hasMany: true,
      index: true,
      // A photo may not have anyone tagged yet; a post is always about someone.
      validate: (value: unknown, { siblingData }: { siblingData: unknown }) =>
        (siblingData as { type?: string }).type === 'photo' ||
        (Array.isArray(value) && value.length > 0) ||
        'Choose who this is about.',
      admin: { description: 'Who this is about (for a photo: who is in it). It appears on each of their pages.' },
    },
    fuzzyDateField('occurredOn', 'When it happened', {
      condition: (data) => data?.type === 'memory' || data?.type === 'photo',
    }),
    {
      name: 'place',
      type: 'text',
      admin: { description: 'Where the photo was taken.', condition: (data) => data?.type === 'photo' },
    },
    {
      name: 'sourcePerson',
      type: 'relationship',
      relationTo: 'people',
      admin: {
        description:
          'Whose memory or words this is, when someone else filed it for them (e.g. Paati, via WhatsApp).',
      },
    },
    { name: 'media', type: 'upload', relationTo: 'media', hasMany: true },
    ...moderationFields,
  ],
}
