import { dateRange } from '@/lib/family/fuzzyDate'
import type { FuzzyDate } from '@/lib/family/types'
import { slugify } from '@/lib/slug'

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

export function categoriesFor(person: CategorySource): Category[] {
  const categories: Category[] = []
  if (person.nativePlace?.trim()) {
    const place = person.nativePlace.trim()
    categories.push({ slug: `from-${slugify(place)}`, title: `People from ${place}` })
  }
  const range = person.birth ? dateRange(person.birth) : null
  if (range) {
    const decade = Math.floor(range[0] / 100000) * 10
    // Only when the date is sure to be within one decade.
    if (Math.floor(range[1] / 100000) * 10 === decade) {
      categories.push({ slug: `born-${decade}s`, title: `Born in the ${decade}s` })
    }
  }
  categories.push(
    person.isLiving ? { slug: 'living', title: 'Living' } : { slug: 'in-memory', title: 'In memory' },
  )
  return categories
}

/** Whether a person belongs to a category (by its slug). */
export function inCategory(person: CategorySource, slug: string): boolean {
  return categoriesFor(person).some((c) => c.slug === slug)
}

/** A category's title from its slug, using one member to recover the place name's spelling. */
export function categoryTitle(slug: string, member?: CategorySource): string | undefined {
  if (slug === 'living') return 'Living'
  if (slug === 'in-memory') return 'In memory'
  const decade = /^born-(\d{4})s$/.exec(slug)
  if (decade) return `Born in the ${decade[1]}s`
  if (slug.startsWith('from-') && member) return categoriesFor(member).find((c) => c.slug === slug)?.title
  return undefined
}
