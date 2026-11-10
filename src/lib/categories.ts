import { dateRange } from '@/lib/family/fuzzyDate'
import type { FuzzyDate } from '@/lib/family/types'
import { slugify } from '@/lib/slug'
import type { LibTranslator } from '@/lib/translator'

/**
 * Categories are worked out from what we know about someone — no tagging
 * needed — and listed at the foot of their page like a wiki's.
 */
export interface Category {
  slug: string
  title: string
}

interface CategorySource {
  nativePlace?: string | null
  birth: FuzzyDate | null
  isLiving: boolean
}

/** What a category is about; its title is worked out from this. */
type CategoryKind =
  | { slug: string; kind: 'from'; place: string }
  | { slug: string; kind: 'bornIn'; decade: string }
  | { slug: 'living'; kind: 'living' }
  | { slug: 'in-memory'; kind: 'inMemory' }

function kindsFor(person: CategorySource): CategoryKind[] {
  const categories: CategoryKind[] = []
  if (person.nativePlace?.trim()) {
    const place = person.nativePlace.trim()
    categories.push({ slug: `from-${slugify(place)}`, kind: 'from', place })
  }
  const range = person.birth ? dateRange(person.birth) : null
  if (range) {
    const decade = Math.floor(range[0] / 100000) * 10
    // Only when the date is sure to be within one decade.
    if (Math.floor(range[1] / 100000) * 10 === decade) {
      categories.push({ slug: `born-${decade}s`, kind: 'bornIn', decade: String(decade) })
    }
  }
  categories.push(person.isLiving ? { slug: 'living', kind: 'living' } : { slug: 'in-memory', kind: 'inMemory' })
  return categories
}

function titleOf(category: CategoryKind, t: LibTranslator): string {
  switch (category.kind) {
    case 'from':
      return t('categories.from', { place: category.place })
    case 'bornIn':
      return t('categories.bornIn', { decade: category.decade })
    case 'living':
      return t('categories.living')
    case 'inMemory':
      return t('categories.inMemory')
  }
}

export function categoriesFor(person: CategorySource, t: LibTranslator): Category[] {
  return kindsFor(person).map((c) => ({ slug: c.slug, title: titleOf(c, t) }))
}

/** Whether a person belongs to a category (by its slug). */
export function inCategory(person: CategorySource, slug: string): boolean {
  return kindsFor(person).some((c) => c.slug === slug)
}

/** A category's title from its slug, using one member to recover the place name's spelling. */
export function categoryTitle(slug: string, t: LibTranslator, member?: CategorySource): string | undefined {
  if (slug === 'living') return t('categories.living')
  if (slug === 'in-memory') return t('categories.inMemory')
  const decade = /^born-(\d{4})s$/.exec(slug)
  if (decade) return t('categories.bornIn', { decade: decade[1] })
  if (slug.startsWith('from-') && member) return categoriesFor(member, t).find((c) => c.slug === slug)?.title
  return undefined
}
