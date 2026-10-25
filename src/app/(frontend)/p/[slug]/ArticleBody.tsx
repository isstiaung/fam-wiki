import { RichText } from '@payloadcms/richtext-lexical/react'
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import React from 'react'

import { headingId, plainText, type EditorState } from '@/lib/wikiLinks'

/**
 * An article (already passed through resolveWikiLinks), with headings given
 * ids so the contents box can link to them — the same ids headings() gives
 * for the same state.
 */
export function ArticleBody({ state }: { state: EditorState }) {
  let count = 0
  return (
    <div className="prose article">
      <RichText
        data={state as unknown as SerializedEditorState}
        converters={({ defaultConverters }) => ({
          ...defaultConverters,
          heading: ({ node, nodesToJSX }) => {
            const Tag = (['h1', 'h2', 'h3', 'h4'].includes(node.tag) ? node.tag : 'h2') as 'h2'
            return (
              <Tag id={headingId(plainText(node as never), count++)}>
                {nodesToJSX({ nodes: node.children })}
              </Tag>
            )
          },
        })}
      />
    </div>
  )
}
