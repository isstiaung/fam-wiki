import type { CollectionBeforeChangeHook, CollectionConfig, Validate } from 'payload'

import { adminOnly } from '@/access'
import { moderationFields } from '@/fields/submittedBy'
import { personName } from '@/hooks/personName'
import { buildGraph, isAncestor } from '@/lib/family/graph'
import { loadFamily, refId } from '@/lib/family/load'
import { TRUSTED_IMPORT } from '@/lib/import/apply'

const validateChild: Validate = async (value, { siblingData, req, id }) => {
  const parent = refId((siblingData as { parent?: number }).parent)
  const child = refId(value)
  if (!parent || !child) return true
  if (parent === child) return 'Someone cannot be their own parent.'

  const existing = await req.payload.find({
    collection: 'parent-links',
    where: {
      and: [
        { parent: { equals: parent } },
        { child: { equals: child } },
        ...(id ? [{ id: { not_equals: id } }] : []),
      ],
    },
    limit: 1,
    depth: 0,
    req,
  })
  if (existing.totalDocs) return 'This parent link already exists.'

  // A spreadsheet import was checked for ancestry loops as a whole; reloading
  // the family for every one of its links would be slow.
  if (req.context?.[TRUSTED_IMPORT]) return true

  const graph = buildGraph(await loadFamily(req.payload))
  if (isAncestor(graph, child, parent)) {
    return 'This would make someone their own ancestor.'
  }
  return true
}

const setTitle: CollectionBeforeChangeHook = async ({ data, req }) => {
  data.title = `${await personName(req, data.parent)} → ${await personName(req, data.child)}`
  return data
}

export const ParentLinks: CollectionConfig = {
  slug: 'parent-links',
  labels: { singular: 'Parent link', plural: 'Parent links' },
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'kind', '_status'],
    description: 'Who is whose parent. Siblings are derived from shared parents.',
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
    { name: 'parent', type: 'relationship', relationTo: 'people', required: true, index: true },
    {
      name: 'child',
      type: 'relationship',
      relationTo: 'people',
      required: true,
      index: true,
      validate: validateChild,
    },
    {
      name: 'kind',
      type: 'select',
      required: true,
      defaultValue: 'biological',
      options: [
        { label: 'Biological', value: 'biological' },
        { label: 'Adoptive', value: 'adoptive' },
        { label: 'Step', value: 'step' },
        { label: 'Guardian', value: 'guardian' },
      ],
      admin: {
        description:
          'Members see adoptive and step parents simply as parents, and never see an adopted person’s biological links.',
      },
    },
    ...moderationFields,
  ],
}
