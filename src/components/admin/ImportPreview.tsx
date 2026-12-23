'use client'

import { useFormatter, useTranslations } from 'next-intl'
import React from 'react'

import type { ImportPreview as Preview } from '@/lib/import/preview'
import type { ImportField } from '@/lib/import/values'

/** Long lists start folded, so the changes that matter stay in view. */
const FOLD_OVER = 12

const personHref = (p: { id: number; slug?: string | null }) => (p.slug ? `/p/${p.slug}` : `/admin/collections/people/${p.id}`)

/**
 * What an import would do, before it does it: new people, field-by-field
 * updates (with a choice where the wiki was edited since the last import),
 * and what it leaves alone.
 */
export function ImportPreview({
  preview,
  useSheet,
  onUseSheet,
  disabled,
}: {
  preview: Preview
  useSheet: Record<string, ImportField[]>
  onUseSheet: (next: Record<string, ImportField[]>) => void
  disabled?: boolean
}) {
  const t = useTranslations('admin.import.preview')
  const format = useFormatter()

  const choose = (id: number, field: ImportField, sheet: boolean) => {
    const fields = (useSheet[id] ?? []).filter((f) => f !== field)
    onUseSheet({ ...useSheet, [id]: sheet ? [...fields, field] : fields })
  }

  const stats = [
    { key: 'new', count: preview.create.length },
    { key: 'updated', count: preview.update.length },
    { key: 'unchanged', count: preview.unchanged },
    { key: 'links', count: preview.parentLinks.length + preview.partnerships.length },
    { key: 'missing', count: preview.missing.length },
    { key: 'skipped', count: preview.skipped.length },
  ] as const

  return (
    <section className="fw-preview" aria-label={t('title')}>
      <h3>{preview.firstImport ? t('titleFirst') : t('title')}</h3>
      <ul className="fw-stats">
        {stats.map((s) => (
          <li key={s.key} className={s.count ? `fw-stat-${s.key}` : 'fw-stat-zero'}>
            <strong>{format.number(s.count)}</strong> {t(`stats.${s.key}`, { count: s.count })}
          </li>
        ))}
      </ul>

      {preview.update.length > 0 && (
        <details open className="fw-preview-group">
          <summary>{t('updated', { count: preview.update.length })}</summary>
          {preview.update.map((u) => (
            <div key={u.id} className="fw-person-diff">
              <h4>
                <a href={personHref(u)} target="_blank" rel="noreferrer">
                  {u.name}
                </a>
              </h4>
              <ul className="fw-diff">
                {u.changes.map((c) =>
                  c.conflict ? (
                    <li key={c.field} className="fw-conflict">
                      <span className="fw-diff-field">{c.label}</span>
                      <span className="fw-diff-change">
                        <span className="fw-conflict-note">{t('conflict')}</span>
                        <label className="fw-choice">
                          <input
                            type="radio"
                            name={`choice-${u.id}-${c.field}`}
                            checked={!useSheet[u.id]?.includes(c.field)}
                            onChange={() => choose(u.id, c.field, false)}
                            disabled={disabled}
                          />
                          <span>{t('keepWiki', { value: c.wiki })}</span>
                        </label>
                        <label className="fw-choice">
                          <input
                            type="radio"
                            name={`choice-${u.id}-${c.field}`}
                            checked={!!useSheet[u.id]?.includes(c.field)}
                            onChange={() => choose(u.id, c.field, true)}
                            disabled={disabled}
                          />
                          <span>{t('useSheet', { value: c.sheet })}</span>
                        </label>
                      </span>
                    </li>
                  ) : (
                    <li key={c.field}>
                      <span className="fw-diff-field">{c.label}</span>
                      <span className="fw-diff-change">
                        <del>{c.wiki}</del> <span aria-hidden="true">→</span> <ins>{c.sheet}</ins>
                      </span>
                    </li>
                  ),
                )}
              </ul>
            </div>
          ))}
        </details>
      )}

      {preview.create.length > 0 && (
        <details open={preview.create.length <= FOLD_OVER} className="fw-preview-group">
          <summary>{t('new', { count: preview.create.length })}</summary>
          <ul className="fw-names">
            {preview.create.map((p) => (
              <li key={p.key}>{p.name}</li>
            ))}
          </ul>
        </details>
      )}

      {preview.parentLinks.length + preview.partnerships.length > 0 && (
        <details open={preview.parentLinks.length + preview.partnerships.length <= FOLD_OVER} className="fw-preview-group">
          <summary>{t('links', { count: preview.parentLinks.length + preview.partnerships.length })}</summary>
          <ul className="fw-names">
            {/* By position: people with the same names give the same line. */}
            {[...preview.parentLinks, ...preview.partnerships].map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </details>
      )}

      {preview.skipped.length > 0 && (
        <details open className="fw-preview-group fw-attention">
          <summary>{t('skipped', { count: preview.skipped.length })}</summary>
          <ul className="fw-names">
            {preview.skipped.map((s) => (
              <li key={s.id}>
                <a href={personHref(s)} target="_blank" rel="noreferrer">
                  {s.name}
                </a>
                {' — '}
                {s.reason}
              </li>
            ))}
          </ul>
        </details>
      )}

      {(preview.missing.length > 0 || preview.missingLinks.length > 0) && (
        <details open className="fw-preview-group fw-attention">
          <summary>{t('missing', { count: preview.missing.length + preview.missingLinks.length })}</summary>
          <p className="fw-note">{t('missingNote')}</p>
          <ul className="fw-names">
            {preview.missing.map((m) => (
              <li key={m.id}>
                <a href={personHref(m)} target="_blank" rel="noreferrer">
                  {m.name}
                </a>{' '}
                <span className="fw-kind">{t('key', { key: m.key })}</span>
              </li>
            ))}
            {preview.missingLinks.map((line, i) => (
              <li key={`link-${i}`}>{line}</li>
            ))}
          </ul>
        </details>
      )}

      {preview.kept.length > 0 && (
        <details open={preview.kept.length <= FOLD_OVER} className="fw-preview-group">
          <summary>{t('kept', { count: preview.kept.length })}</summary>
          <p className="fw-note">{t('keptNote')}</p>
          <ul className="fw-names">
            {preview.kept.map((k) => (
              <li key={k.id}>
                <a href={personHref(k)} target="_blank" rel="noreferrer">
                  {k.name}
                </a>
                {': '}
                {k.fields.map((f) => t('keptField', { field: f.label, wiki: f.wiki, sheet: f.sheet })).join('; ')}
              </li>
            ))}
          </ul>
        </details>
      )}

      {preview.notes.length > 0 && (
        <details open className="fw-preview-group">
          <summary>{t('notes', { count: preview.notes.length })}</summary>
          <ul className="fw-names">
            {preview.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
