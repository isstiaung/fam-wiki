import { getTranslations } from 'next-intl/server'
import React, { Suspense } from 'react'

import { DevDataLinks } from './DevDataLinks'

/** The datasets, in the order their ports are listed in DEV_DATA_SWITCH. */
const DATASETS = ['demo', 'worst', 'empty', 'many'] as const

/**
 * Development only: a switch between dev servers that each run on another
 * dataset (demo, worst case, empty, 1,000 people), for stress-testing the UI.
 * Shown when NODE_ENV is development and DEV_DATA_SWITCH lists the servers'
 * ports, e.g. DEV_DATA_SWITCH=3410,3411,3412,3413 (see `pnpm seed`).
 */
export async function DevDataSwitch() {
  const ports = process.env.DEV_DATA_SWITCH?.split(',').map((p) => p.trim())
  if (process.env.NODE_ENV !== 'development' || !ports?.length) return null
  const t = await getTranslations('shell.devData')
  const options = ports
    .slice(0, DATASETS.length)
    .map((port, i) => ({ port, label: t(DATASETS[i]) }))
    .filter((o) => /^\d+$/.test(o.port))
  return (
    <Suspense fallback={null}>
      <DevDataLinks label={t('label')} options={options} current={process.env.PORT ?? '3000'} />
    </Suspense>
  )
}
