'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import React, { useState } from 'react'

/**
 * The submit row of the wiki's forms. Members send for review, as always. An
 * admin publishes straight away by default (they approve their own changes,
 * and loading the family's history shouldn't mean approving each edit twice),
 * with a way to send it to the review queue instead, e.g. for a co-admin to
 * check. The server decides again (src/lib/moderation.ts publishesNow).
 */
export function PublishChoice({ canPublish, cancelHref }: { canPublish: boolean; cancelHref: string }) {
  const t = useTranslations('common')
  const [review, setReview] = useState(false)
  const publishing = canPublish && !review

  return (
    <div className="publish-choice">
      {canPublish && (
        <label className="inline">
          <input type="checkbox" name="review" checked={review} onChange={(e) => setReview(e.target.checked)} />
          <span>
            {t('publishChoice.review')} <span className="hint">{t('publishChoice.reviewHint')}</span>
          </span>
        </label>
      )}
      <div className="form-actions">
        <button type="submit" className="button">
          {/* Both labels share one cell, so ticking the box above doesn't resize the button. */}
          <span className="button-labels">
            <span aria-hidden={!publishing} data-hidden={!publishing || undefined}>
              {t('publish')}
            </span>
            <span aria-hidden={publishing} data-hidden={publishing || undefined}>
              {t('sendForReview')}
            </span>
          </span>
        </button>
        <Link href={cancelHref}>{t('cancel')}</Link>
        {publishing && <span className="hint">{t('publishChoice.live')}</span>}
      </div>
    </div>
  )
}
