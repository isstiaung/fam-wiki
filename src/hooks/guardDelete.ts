import { APIError, type CollectionBeforeDeleteHook, type CollectionSlug, type Where } from 'payload'

/**
 * Payload's foreign keys are ON DELETE SET NULL, so deleting a record that a
 * required relationship points at fails deep in SQLite with a NOT NULL error.
 * Check first and say plainly what still refers to it.
 */
export const blockDeleteWhileReferenced =
  (
    references: {
      collection: CollectionSlug
      where: (id: number | string) => Where
      what: string
    }[],
  ): CollectionBeforeDeleteHook =>
  async ({ id, req }) => {
    const found: string[] = []
    for (const ref of references) {
      const { totalDocs } = await req.payload.count({
        collection: ref.collection,
        where: ref.where(id),
        req,
      })
      if (totalDocs) found.push(`${totalDocs} ${ref.what}`)
    }
    if (found.length) {
      throw new APIError(
        `Can’t delete: still referenced by ${found.join(', ')}. Remove those first.`,
        400,
      )
    }
  }
