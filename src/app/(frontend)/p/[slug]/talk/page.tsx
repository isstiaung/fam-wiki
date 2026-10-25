import React from 'react'

import { loadPersonContent } from '@/lib/content'
import { Notice } from '../../../components'
import { Shell } from '../../../shell/Shell'
import { loadPersonPage } from '../data'
import { PersonHeader } from '../PersonHeader'
import { Discussion } from '../sections'

/** The talk page: the family's ongoing conversation about this person. */
export default async function TalkPage({ params, searchParams }: PageProps<'/p/[slug]/talk'>) {
  const { slug } = await params
  const query = await searchParams
  const data = await loadPersonPage(slug, query, '/talk')
  const content = await loadPersonContent(data.viewer, data.person.id)

  return (
    <Shell viewer={data.viewer} path={data.here}>
      <Notice error={query.error} />
      <PersonHeader data={data} tab="talk" />
      <div className="prose">
        <Discussion personId={data.person.id} messages={content.discussion} />
      </div>
    </Shell>
  )
}
