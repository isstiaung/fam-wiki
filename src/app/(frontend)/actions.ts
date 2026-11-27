'use server'

import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import { revalidatePath } from 'next/cache.js'
import { redirect } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'

import { safeReturnTo } from '@/auth/returnTo'
import { parseFuzzyDateInput } from '@/lib/family/fuzzyDate'
import { LANGUAGES } from '@/lib/family/kinship/terms'
import { pendingEditByOther, saveChange } from '@/lib/moderation'
import { saveUploads } from '@/lib/uploads'
import { requireViewer, type Viewer } from '@/lib/viewer'
import config from '@/payload.config'
import { askedForReview, fail, ids, oneOf, publishedPeople, savedQuery, text, withMedia } from './formInput'

// Every action here re-checks the viewer and whitelists its input: render-time
// gating is not a security boundary, and writes run with overrideAccess.

/**
 * Files shared into the app (Android share target) are uploaded before the
 * entry exists. Accept only the viewer's own uploads that no entry uses yet,
 * so nobody can attach someone else's files by guessing ids.
 */
async function claimSharedMedia(viewer: Viewer, mediaIds: string[]) {
  if (!mediaIds.length) return []
  // A post never has more than a handful; also keeps the query under D1's limit.
  mediaIds = mediaIds.slice(0, 50)
  const mine = await viewer.payload.find({
    collection: 'media',
    where: { and: [{ id: { in: mediaIds } }, { uploadedBy: { equals: viewer.user.id } }] },
    pagination: false,
    depth: 0,
  })
  const free: number[] = []
  for (const m of mine.docs) {
    const used = await viewer.payload.count({ collection: 'entries', where: { media: { in: [m.id] } } })
    if (!used.totalDocs) free.push(m.id)
  }
  return free
}

export async function submitEntry(formData: FormData) {
  const viewer = await requireViewer('/add')
  const t = await getTranslations('actions')

  const type = text(formData, 'type') === 'news' ? 'news' : 'memory'
  const title = text(formData, 'title', 200)
  const body = text(formData, 'body')
  const subjects = await publishedPeople(viewer, ids(formData, 'subjects'))
  const [source] = await publishedPeople(viewer, ids(formData, 'sourcePerson').slice(0, 1))
  const files = formData
    .getAll('files')
    .filter((f): f is File => f instanceof File && f.size > 0)

  const shared = await claimSharedMedia(viewer, ids(formData, 'sharedMedia'))
  // Shared and directly uploaded files stay attached if the form comes back with an error.
  const back = withMedia(safeReturnTo(text(formData, 'back')), shared)

  if (!subjects.length) fail(back, t('chooseSubjects'))
  if (!body && !files.length && !shared.length) fail(back, t('addWordsOrFile'))

  const occurredOn =
    type === 'memory'
      ? parseFuzzyDateInput(text(formData, 'occurredOn', 40), formData.get('circa') === 'on')
      : null
  if (occurredOn === 'invalid') fail(back, t('memoryDateFormat'))

  let media: number[]
  try {
    media = await saveUploads(viewer.payload, viewer.user, files, await getTranslations('lib'))
  } catch (e) {
    fail(back, e instanceof Error ? e.message : t('uploadFailed'))
  }

  const saved = await saveChange(
    viewer.payload,
    'entries',
    viewer.user,
    {
      type,
      title: title || undefined,
      body: body || undefined,
      subjects: subjects.map((s) => s.id),
      sourcePerson: source?.id,
      occurredOn: occurredOn ?? undefined,
      media: [...shared, ...media],
    },
    { review: askedForReview(formData) },
  )

  // Back to the person the post was started from, if they're one of its subjects.
  const startedFrom = subjects.find((s) => String(s.id) === text(formData, 'person')) ?? subjects[0]
  revalidatePath('/me')
  redirect(`/p/${startedFrom.slug}?${savedQuery('entry', saved)}`)
}

export async function saveArticle(formData: FormData) {
  const viewer = await requireViewer('/')
  const t = await getTranslations('actions')
  const [person] = await publishedPeople(viewer, ids(formData, 'person').slice(0, 1))
  if (!person) fail('/', t('personNotInTree'))

  const markdown = text(formData, 'markdown', 100_000)
  const editorConfig = await editorConfigFactory.default({ config: await config })
  const body = convertMarkdownToLexical({ editorConfig, markdown })

  // Edit the latest version (which may be someone's pending draft) so a second
  // edit builds on the first rather than silently replacing it.
  const existing = await viewer.payload.find({
    collection: 'articles',
    where: { person: { equals: person.id } },
    draft: true,
    limit: 1,
    depth: 0,
  })
  const blocked = await pendingEditByOther(viewer.payload, 'articles', existing.docs[0]?.id, viewer.user)
  if (blocked) fail(`/p/${person.slug}/edit`, t('pendingByOther', { who: blocked.name || t('someone') }))
  const saved = await saveChange(
    viewer.payload,
    'articles',
    viewer.user,
    { person: person.id, body },
    { id: existing.docs[0]?.id, review: askedForReview(formData) },
  )

  revalidatePath('/me')
  redirect(`/p/${person.slug}?${savedQuery('article', saved)}`)
}

export async function addComment(formData: FormData) {
  const viewer = await requireViewer('/')
  const t = await getTranslations('actions')
  const back = safeReturnTo(text(formData, 'back'))
  const body = text(formData, 'body', 5_000)
  const [entryId] = ids(formData, 'entry')
  const [parentId] = ids(formData, 'parent')
  if (!body || !entryId) fail(back, t('writeSomething'))

  const entry = await viewer.payload.find({
    collection: 'entries',
    where: { and: [{ id: { equals: entryId } }, { _status: { equals: 'published' } }] },
    limit: 1,
    depth: 0,
  })
  if (!entry.docs.length) fail(back, t('commentOnPublishedOnly'))

  if (parentId) {
    const parent = await viewer.payload.findByID({
      collection: 'comments',
      id: parentId,
      depth: 0,
      disableErrors: true,
    })
    // One level of replies, and only within the same entry.
    const parentEntry = typeof parent?.entry === 'object' ? parent.entry.id : parent?.entry
    if (!parent || String(parentEntry) !== entryId || parent.parent) {
      fail(back, t('replyOnThisPostOnly'))
    }
  }

  await viewer.payload.create({
    collection: 'comments',
    data: {
      entry: Number(entryId),
      parent: parentId ? Number(parentId) : undefined,
      author: viewer.user.id,
      body,
    },
    user: viewer.user,
    overrideAccess: true,
  })
  // Same page with only a #hash would be a client-side scroll; revalidating
  // makes the action response carry the fresh page.
  revalidatePath(back)
  redirect(`${back}#entry-${entryId}`)
}

export async function postDiscussion(formData: FormData) {
  const viewer = await requireViewer('/')
  const t = await getTranslations('actions')
  const [person] = await publishedPeople(viewer, ids(formData, 'person').slice(0, 1))
  const body = text(formData, 'body', 5_000)
  if (!person) fail('/', t('personNotInTree'))
  const talk = `/p/${person.slug}/talk`
  if (!body) fail(talk, t('writeSomething'))

  await viewer.payload.create({
    collection: 'discussion-messages',
    data: { person: person.id, author: viewer.user.id, body },
    user: viewer.user,
    overrideAccess: true,
  })
  // Same page plus a #hash would be a client-side scroll; revalidate so the
  // new message shows.
  revalidatePath(talk)
  redirect(`${talk}#discussion`)
}

export async function setKinshipLanguage(formData: FormData) {
  const viewer = await requireViewer('/me')
  const language = oneOf(text(formData, 'language'), LANGUAGES, 'en')

  // Users may update their own account, and this field has no extra restriction.
  await viewer.payload.update({
    collection: 'users',
    id: viewer.user.id,
    data: { kinshipLanguage: language },
    user: viewer.user,
    overrideAccess: false,
  })
  redirect('/me?saved=1')
}
