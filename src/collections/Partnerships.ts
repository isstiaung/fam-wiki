import type { CollectionBeforeChangeHook, CollectionConfig, Validate } from 'payload'

import { adminOnly } from '@/access'
import { moderationFields } from '@/fields/submittedBy'
import { personName } from '@/hooks/personName'
import { fuzzyDateField } from '@/fields/fuzzyDate'
import { refId } from '@/lib/family/load'

const validatePartner: Validate = async (value, { siblingData, req, id }) => {
  const a = refId((siblingData as { personA?: number }).personA)
  const b = refId(value)
  if (!a || !b) return true
  if (a === b) return 'Someone cannot partner themselves.'

  const existing = await req.payload.find({
    collection: 'partnerships',
    where: {
      and: [
        {
          or: [
            { and: [{ personA: { equals: a } }, { personB: { equals: b } }] },
            { and: [{ personA: { equals: b } }, { personB: { equals: a } }] },
          ],
        },
        ...(id ? [{ id: { not_equals: id } }] : []),
      ],
    },
    limit: 1,
    depth: 0,
    req,
  })
  return existing.totalDocs ? 'This partnership already exists.' : true
}

const setTitle: CollectionBeforeChangeHook = async ({ data, req }) => {
  data.title = `${await personName(req, data.personA)} & ${await personName(req, data.personB)}`
  return data
}

export const Partnerships: CollectionConfig = {
  slug: 'partnerships',
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'endReason', '_status'],
    description: 'Marriages and partnerships, including ones that have ended.',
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
  hooks: { beforeChange: [setTitle] },
  fields: [
    { name: 'title', type: 'text', admin: { hidden: true } },
    {
      type: 'row',
      fields: [
        { name: 'personA', type: 'relationship', relationTo: 'people', required: true, index: true },
        {
          name: 'personB',
          type: 'relationship',
          relationTo: 'people',
          required: true,
          index: true,
          validate: validatePartner,
        },
      ],
    },
    {
      name: 'order',
      type: 'number',
      min: 1,
      admin: { description: '1st, 2nd marriage… for either partner. Optional.' },
    },
    fuzzyDateField('start', 'Married / started'),
    fuzzyDateField('end', 'Ended'),
    {
      name: 'endReason',
      type: 'select',
      options: [
        { label: 'Death', value: 'death' },
        { label: 'Divorce', value: 'divorce' },
        { label: 'Separation', value: 'separation' },
      ],
      admin: {
        description: 'Members don’t see partnerships that ended in divorce or separation.',
      },
    },
    ...moderationFields,
  ],
}
