import type { Access, CollectionConfig, Where } from 'payload'

import { adminOnly, isActive, isAdmin } from '@/access'

/**
 * Members never see hidden messages; admins see everything. Spelled out as
 * "false or unset" because `not_equals: true` compiles to SQL `hidden != 1`,
 * which is never true for NULL and would hide every unflagged message.
 */
export const notHidden: Where = { or: [{ hidden: { equals: false } }, { hidden: { exists: false } }] }

export const visibleUnlessHidden: Access = ({ req: { user } }) =>
  isAdmin(user) ? true : isActive(user) ? notHidden : false

const conversationFields = (target: 'entry' | 'person') => [
  target === 'entry'
    ? { name: 'entry', type: 'relationship' as const, relationTo: 'entries' as const, required: true, index: true }
    : { name: 'person', type: 'relationship' as const, relationTo: 'people' as const, required: true, index: true },
  { name: 'author', type: 'relationship' as const, relationTo: 'users' as const, required: true },
  { name: 'body', type: 'textarea' as const, required: true },
  {
    name: 'hidden',
    type: 'checkbox' as const,
    admin: { description: 'Hidden messages disappear for members but are kept.' },
  },
]

/**
 * Comments on a news or memory entry, with one level of replies. Discussion
 * isn't moderated: it publishes instantly and admins can hide it afterwards.
 */
export const Comments: CollectionConfig = {
  slug: 'comments',
  admin: { useAsTitle: 'body', defaultColumns: ['body', 'author', 'entry', 'hidden'] },
  access: {
    read: visibleUnlessHidden,
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  fields: [
    ...conversationFields('entry'),
    {
      name: 'parent',
      type: 'relationship',
      relationTo: 'comments',
      admin: { description: 'The comment this replies to.' },
    },
  ],
}

/** The ongoing chat-style thread on a person's page. */
export const DiscussionMessages: CollectionConfig = {
  slug: 'discussion-messages',
  labels: { singular: 'Discussion message', plural: 'Discussion' },
  admin: { useAsTitle: 'body', defaultColumns: ['body', 'author', 'person', 'hidden'] },
  access: {
    read: visibleUnlessHidden,
    create: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
  fields: conversationFields('person'),
}
