'use server'

import { randomUUID } from 'node:crypto'

import { redirect } from 'next/navigation.js'
import { getTranslations } from 'next-intl/server'

import { safeReturnTo } from '@/auth/returnTo'
import { NAKSHATRA_OPTIONS, RASI_OPTIONS } from '@/lib/family/traditional'
import { raisingParents } from '@/lib/family/chart'
import { parseFuzzyDateInput } from '@/lib/family/fuzzyDate'
import { loadFamily } from '@/lib/family/load'
import { visibleFamily } from '@/lib/family/visibility'
import { changeSetWriter, pendingEditByOther, publishesNow, saveChange } from '@/lib/moderation'
import { mimeTypeOf } from '@/lib/uploadRules'
import { saveUploads } from '@/lib/uploads'
import { requireViewer } from '@/lib/viewer'
import { askedForReview, fail, firstId, oneOf, publishedPerson, savedQuery, text } from './formInput'

// Members propose changes to the tree; everything is saved as drafts for an
// admin. An admin's changes go live straight away unless they ask for review.
// Inputs are whitelisted here because writes run with overrideAccess.

const RELATIONS = ['child', 'parent', 'sibling', 'partner'] as const
const KINDS = ['biological', 'adoptive', 'step', 'guardian'] as const
const GENDERS = ['male', 'female', 'unknown'] as const

/** Clears a fuzzy date group. */
const EMPTY_DATE: { value: string | null; precision: null; circa: null } = {
  value: null,
  precision: null,
  circa: null,
}

/**
 * The person fields a member may set. Empty text clears a field (null) so an
 * edit can remove something; the review diff shows exactly what changed.
 */
async function personFields(formData: FormData, back: string) {
  const t = await getTranslations('actions')
  const isPlaceholder = formData.get('isPlaceholder') === 'on'
  const givenName = text(formData, 'givenName', 100)
  if (!givenName && !isPlaceholder) fail(back, t('addNameOrPlaceholder'))

  const birth = parseFuzzyDateInput(text(formData, 'birth', 40))
  const death = parseFuzzyDateInput(text(formData, 'death', 40))
  if (birth === 'invalid' || death === 'invalid') {
    fail(back, t('datesFormat'))
  }
  const birthOrder = Number(text(formData, 'birthOrder', 3))
  const optional = (name: string, max?: number) => text(formData, name, max) || null
  const nakshatram = text(formData, 'nakshatram')
  const rasi = text(formData, 'rasi')

  return {
    givenName: givenName || 'Unknown',
    familyName: optional('familyName', 100),
    // Empty means "work it out from the names" (see the People hook).
    displayName: text(formData, 'displayName', 200) || (isPlaceholder && !givenName ? 'Name unknown' : null),
    nicknames: text(formData, 'nicknames', 300)
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean)
      .map((name) => ({ name })),
    gender: oneOf(text(formData, 'gender'), GENDERS, 'unknown'),
    isPlaceholder,
    isLiving: formData.get('isLiving') === 'on' && !death,
    birth: birth ?? EMPTY_DATE,
    death: death ?? EMPTY_DATE,
    birthOrder: Number.isInteger(birthOrder) && birthOrder >= 1 ? birthOrder : null,
    nativePlace: optional('nativePlace', 200),
    currentLocation: optional('currentLocation', 200),
    occupation: optional('occupation', 200),
    education: optional('education', 200),
    phone: optional('phone', 40),
    email: optional('email', 200),
    address: optional('address', 1000),
    nakshatram: NAKSHATRA_OPTIONS.some((o) => o.value === nakshatram) ? nakshatram : null,
    rasi: RASI_OPTIONS.some((o) => o.value === rasi) ? rasi : null,
  }
}

/**
 * Add a relative of someone already in the tree: a new person (or an existing
 * one) plus the links between them, all in one change set for review.
 */
export async function proposeRelative(formData: FormData) {
  const viewer = await requireViewer('/people/new')
  const t = await getTranslations('actions')
  const back = safeReturnTo(text(formData, 'back'))

  const relative = await publishedPerson(viewer, firstId(formData, 'relative'))
  if (!relative) fail(back, t('chooseRelative'))
  const relation = oneOf(text(formData, 'relation'), RELATIONS, 'child')
  const kind = oneOf(text(formData, 'kind'), KINDS, 'biological')
  const existing = await publishedPerson(viewer, firstId(formData, 'existing'))
  if (existing && String(existing.id) === String(relative.id)) {
    fail(back, t('notOwnRelative'))
  }

  // Validated before anything is saved (it may send the form back).
  const fields = existing ? undefined : await personFields(formData, back)
  const other = relation === 'child' ? await publishedPerson(viewer, firstId(formData, 'otherParent')) : undefined

  // An admin's new relative and links go live together, or not at all.
  const live = publishesNow(viewer.user, askedForReview(formData))
  const writer = changeSetWriter(viewer.payload, viewer.user, { live, changeSet: randomUUID() })
  const save = writer.save
  const saves = async () => {
    const personId = existing?.id ?? (await save('people', fields!))

    switch (relation) {
      case 'child': {
        await save('parent-links', { parent: relative.id, child: personId, kind })
        if (other && other.id !== relative.id) {
          await save('parent-links', { parent: other.id, child: personId, kind })
        }
        break
      }
      case 'parent':
        await save('parent-links', { parent: personId, child: relative.id, kind })
        break
      case 'partner':
        await save('partnerships', { personA: relative.id, personB: personId })
        break
      case 'sibling': {
        // Siblings are derived from shared parents, so link the new person to
        // the parents who raised the relative — as this viewer sees them, so a
        // member never links to hidden birth parents — or to a placeholder
        // parent if none are known. The link type is the one the member chose.
        const family = visibleFamily(await loadFamily(viewer.payload), viewer.role)
        let parents = raisingParents(
          family.parentLinks.filter((l) => l.childId === String(relative.id)),
        ).map(Number)
        if (!parents.length) {
          const placeholder = await save('people', {
            givenName: 'Unknown',
            displayName: `Parent of ${relative.displayName ?? 'them'}`,
            gender: 'unknown',
            isPlaceholder: true,
            isLiving: false,
          })
          await save('parent-links', { parent: placeholder, child: relative.id, kind: 'biological' })
          parents = [placeholder]
        }
        for (const parent of parents) {
          await save('parent-links', { parent, child: personId, kind })
        }
        break
      }
    }
  }

  if (!live) {
    await saves()
    redirect(`/p/${relative.slug}?${savedQuery('person', viewer.role === 'admin' ? 'review' : 'draft')}`)
  }
  // Published records are checked as they're saved (drafts wait for review),
  // so a live save can be refused, e.g. a link that already exists.
  let refused: string | undefined
  try {
    await writer.run(saves)
  } catch (e) {
    refused = validationMessage(e) ?? t('saveFailed')
  }
  if (refused) fail(back, refused)
  redirect(`/p/${relative.slug}?${savedQuery('person', 'published')}`)
}

/** The reasons Payload gives for refusing a save, if that's what this is. */
function validationMessage(error: unknown): string | undefined {
  const errors = (error as { data?: { errors?: { message?: string }[] } })?.data?.errors
  const messages = errors?.map((e) => e.message).filter(Boolean)
  return messages?.length ? messages.join(' ') : undefined
}

/** Propose changes to someone's details. */
export async function proposePersonEdit(formData: FormData) {
  const viewer = await requireViewer('/')
  const t = await getTranslations('actions')
  const person = await publishedPerson(viewer, firstId(formData, 'person'))
  if (!person) fail('/', t('personNotInTree'))
  const back = `/p/${person.slug}/details`
  const blocked = await pendingEditByOther(viewer.payload, 'people', person.id, viewer.user)
  if (blocked) fail(back, t('pendingByOther', { who: blocked.name || t('someone') }))
  const data: Record<string, unknown> = await personFields(formData, back)

  // A new photo replaces the current one; leaving the input empty keeps it.
  const photo = formData.get('photo')
  if (photo instanceof File && photo.size > 0) {
    if (!mimeTypeOf(photo).startsWith('image/')) fail(back, t('photoMustBeImage'))
    try {
      data.photo = (await saveUploads(viewer.payload, viewer.user, [photo], await getTranslations('lib')))[0]
    } catch (e) {
      fail(back, e instanceof Error ? e.message : t('uploadFailed'))
    }
  }

  const saved = await saveChange(viewer.payload, 'people', viewer.user, data, {
    id: person.id,
    review: askedForReview(formData),
  })
  redirect(`/p/${person.slug}?${savedQuery('details', saved)}`)
}

/** "This is me": ask an admin to link this account to a person in the tree. */
export async function claimPerson(formData: FormData) {
  const viewer = await requireViewer('/me')
  const t = await getTranslations('actions')
  if (viewer.personId) fail('/me', t('alreadyLinked'))
  const person = await publishedPerson(viewer, firstId(formData, 'person'))
  if (!person) fail('/me', t('chooseWhoYouAre'))

  const taken = await viewer.payload.count({
    collection: 'users',
    where: { person: { equals: person.id } },
  })
  if (taken.totalDocs) fail('/me', t('personTaken', { name: person.displayName ?? '' }))

  // Only this action writes `requestedPerson` for a member (the field is admin-only through
  // Payload's API, which would skip the checks above); `person` itself waits for an admin.
  await viewer.payload.update({
    collection: 'users',
    id: viewer.user.id,
    data: { requestedPerson: person.id },
    overrideAccess: true,
  })
  redirect('/me?claimed=1')
}
