import type { CollectionConfig } from 'payload'

import { adminOnly, adminOnlyField } from '@/access'
import { moderationFields } from '@/fields/submittedBy'
import { blockDeleteWhileReferenced } from '@/hooks/guardDelete'
import { NAKSHATRA_OPTIONS, RASI_OPTIONS } from '@/lib/family/traditional'
import { slugify } from '@/lib/slug'
import { fuzzyDateField } from '@/fields/fuzzyDate'

export const People: CollectionConfig = {
  slug: 'people',
  labels: { singular: 'Person', plural: 'People' },
  admin: {
    useAsTitle: 'displayName',
    defaultColumns: ['displayName', 'gender', 'isLiving', '_status'],
    listSearchableFields: ['displayName', 'givenName', 'familyName'],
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
    beforeDelete: [
      blockDeleteWhileReferenced([
        {
          collection: 'parent-links',
          where: (id) => ({ or: [{ parent: { equals: id } }, { child: { equals: id } }] }),
          what: 'parent links',
        },
        {
          collection: 'partnerships',
          where: (id) => ({ or: [{ personA: { equals: id } }, { personB: { equals: id } }] }),
          what: 'partnerships',
        },
        { collection: 'articles', where: (id) => ({ person: { equals: id } }), what: 'article' },
        {
          // Otherwise their memories would stay published with nobody to show them on.
          collection: 'entries',
          where: (id) => ({ or: [{ subjects: { in: [id] } }, { sourcePerson: { equals: id } }] }),
          what: 'memories or news',
        },
        {
          collection: 'discussion-messages',
          where: (id) => ({ person: { equals: id } }),
          what: 'discussion messages',
        },
        {
          collection: 'users',
          where: (id) => ({
            or: [{ person: { equals: id } }, { requestedPerson: { equals: id } }],
          }),
          what: 'accounts',
        },
      ]),
    ],
    beforeValidate: [
      ({ data }) => {
        if (!data) return data
        if (!data.displayName && data.givenName) {
          data.displayName = [data.givenName, data.familyName].filter(Boolean).join(' ')
        }
        if (!data.slug && data.displayName) {
          data.slug = `${slugify(data.displayName)}-${Math.random().toString(36).slice(2, 6)}`
        }
        return data
      },
    ],
  },
  fields: [
    {
      type: 'row',
      fields: [
        { name: 'givenName', type: 'text', required: true },
        {
          name: 'familyName',
          type: 'text',
          admin: { description: 'Surname, initial or family name, as the family writes it.' },
        },
      ],
    },
    {
      name: 'displayName',
      type: 'text',
      admin: { description: 'Defaults to given name + family name.' },
    },
    {
      name: 'nicknames',
      type: 'array',
      admin: { description: 'What people call them: Kutty, Babu, Thatha…' },
      fields: [{ name: 'name', type: 'text', required: true }],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'gender',
          type: 'select',
          required: true,
          defaultValue: 'unknown',
          options: [
            { label: 'Male', value: 'male' },
            { label: 'Female', value: 'female' },
            { label: 'Unknown', value: 'unknown' },
          ],
          admin: { description: 'Needed for kinship terms (periyappa vs periyamma).' },
        },
        {
          name: 'birthOrder',
          type: 'number',
          min: 1,
          admin: {
            description:
              '1 = eldest among siblings. Used for elder/younger terms when birth dates are unknown.',
          },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        { name: 'isLiving', type: 'checkbox', defaultValue: true, label: 'Living' },
        {
          name: 'isPlaceholder',
          type: 'checkbox',
          label: 'Placeholder',
          admin: { description: "Someone whose place we know but whose name we don't." },
        },
      ],
    },
    fuzzyDateField('birth', 'Born'),
    fuzzyDateField('death', 'Died'),
    { name: 'photo', type: 'upload', relationTo: 'media' },
    {
      type: 'collapsible',
      label: 'Places',
      fields: [
        { name: 'nativePlace', type: 'text', label: 'Native place (oor)' },
        { name: 'currentLocation', type: 'text' },
        {
          name: 'placesLived',
          type: 'array',
          fields: [
            { name: 'place', type: 'text', required: true },
            { name: 'years', type: 'text', admin: { placeholder: '1985–1992' } },
          ],
        },
      ],
    },
    {
      type: 'collapsible',
      label: 'Contact',
      admin: { condition: (data) => data?.isLiving !== false },
      fields: [
        { name: 'phone', type: 'text' },
        { name: 'email', type: 'email' },
        { name: 'address', type: 'textarea' },
      ],
    },
    {
      type: 'collapsible',
      label: 'Life',
      fields: [
        { name: 'occupation', type: 'text' },
        { name: 'education', type: 'text' },
      ],
    },
    {
      type: 'row',
      fields: [
        { name: 'nakshatram', type: 'select', options: NAKSHATRA_OPTIONS },
        { name: 'rasi', type: 'select', options: RASI_OPTIONS },
      ],
    },
    {
      name: 'slug',
      type: 'text',
      unique: true,
      index: true,
      admin: { position: 'sidebar', description: 'Used in the page address.' },
    },
    // Where a re-import finds this person again (src/lib/import/diff.ts).
    // Only imports (and admins) set these: a member's draft can't move
    // someone to another sheet's key.
    {
      name: 'importSource',
      type: 'text',
      index: true,
      access: { create: adminOnlyField, update: adminOnlyField },
      admin: {
        position: 'sidebar',
        readOnly: true,
        description: 'The sheet or GEDCOM file they were imported from. Importing it again updates them.',
      },
    },
    {
      name: 'importKey',
      type: 'text',
      access: { create: adminOnlyField, update: adminOnlyField },
      admin: { position: 'sidebar', readOnly: true, description: 'Their key in that sheet.' },
    },
    {
      // What the sheet said at the last import, to tell the sheet's changes
      // from edits made in the wiki since.
      name: 'importedValues',
      type: 'json',
      access: { create: adminOnlyField, update: adminOnlyField },
      admin: { hidden: true },
    },
    ...moderationFields,
  ],
}
