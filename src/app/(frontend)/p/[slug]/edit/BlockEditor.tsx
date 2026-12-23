'use client'

import '@blocknote/mantine/style.css'
import './editor.css'

import { BlockNoteView, lightDefaultTheme } from '@blocknote/mantine'
import { SuggestionMenuController, useCreateBlockNote, type DefaultReactSuggestionItem } from '@blocknote/react'
import React, { useEffect } from 'react'

import { shieldMarkdown } from '@/lib/editorMarkdown'
import type { DirectoryPerson } from '../../../directory.json/route'

// Light, and in the site's Noto type so Tamil, Telugu and Hindi read well.
const theme = { ...lightDefaultTheme, fontFamily: 'var(--font-sans)' }

let directory: Promise<DirectoryPerson[]> | undefined
const loadDirectory = () =>
  (directory ??= fetch('/directory.json')
    .then((r) => (r.ok ? (r.json() as Promise<{ people: DirectoryPerson[] }>) : { people: [] as DirectoryPerson[] }))
    .then((d) => d.people)
    .catch((): DirectoryPerson[] => {
      directory = undefined
      return []
    }))

/**
 * Notion-style editor for a person's article. Markdown in, Markdown out:
 * the server stores it as Lexical rich text. "@" links a relative.
 */
export default function BlockEditor({
  initialMarkdown,
  onChange,
}: {
  initialMarkdown: string
  onChange: (markdown: string) => void
}) {
  const editor = useCreateBlockNote()

  useEffect(() => {
    if (!initialMarkdown.trim()) return
    // HTML or an image address someone wrote into the article stays the text it is: the
    // parser would otherwise load it in this reader's browser (see shieldMarkdown).
    const shielded = shieldMarkdown(initialMarkdown)
    editor.replaceBlocks(editor.document, shielded.restore(editor.tryParseMarkdownToBlocks(shielded.markdown)))
    // Load the article once, when the editor is created.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  const mentions = async (query: string): Promise<DefaultReactSuggestionItem[]> => {
    const q = query.trim().toLowerCase()
    const people = await loadDirectory()
    return people
      .filter((p) => !q || [p.name, ...p.nicknames].some((n) => n.toLowerCase().includes(q)))
      .slice(0, 8)
      .map((p) => ({
        title: p.name,
        subtext: p.label ?? (p.nicknames.join(', ') || p.lifespan),
        onItemClick: () => {
          editor.insertInlineContent([{ type: 'link', href: `/p/${p.slug}`, content: p.name }, ' '])
        },
      }))
  }

  return (
    <BlockNoteView
      editor={editor}
      theme={theme}
      onChange={() => onChange(editor.blocksToMarkdownLossy(editor.document))}
    >
      <SuggestionMenuController triggerCharacter="@" getItems={mentions} />
    </BlockNoteView>
  )
}
