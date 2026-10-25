import { convertLexicalToPlaintext } from '@payloadcms/richtext-lexical/plaintext'
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import type { CollectionConfig } from 'payload'

import { adminOnly } from '@/access'
import { moderationFields } from '@/fields/submittedBy'
import { personName } from '@/hooks/personName'
import { refId } from '@/lib/family/load'

/** One shared wiki article per person. Every edit is a draft until an admin publishes it. */
export const Articles: CollectionConfig = {
  slug: 'articles',
  admin: {
    useAsTitle: 'label',
    defaultColumns: ['label', 'submittedBy', 'updatedAt', '_status'],
  },
  versions: { drafts: true, maxPerDoc: 100 },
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
      async ({ data, req }) => {
        if (!refId(data.person)) return data
        data.label = `About ${await personName(req, data.person)}`
        // Plain text for search; the rich-text JSON would match its own keys.
        data.searchText = data.body
          ? convertLexicalToPlaintext({ data: data.body as SerializedEditorState })
          : ''
        return data
      },
    ],
  },
  fields: [
    { name: 'label', type: 'text', admin: { hidden: true } },
    {
      name: 'person',
      type: 'relationship',
      relationTo: 'people',
      required: true,
      unique: true,
      index: true,
    },
    { name: 'body', type: 'richText' },
    { name: 'searchText', type: 'textarea', admin: { hidden: true } },
    ...moderationFields,
  ],
}
