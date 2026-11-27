// GEDCOM's line format: `level [@xref@] TAG [value]`, nested by level, with
// long text continued on CONC/CONT lines. The npm parsers either bundle
// graphlib and lodash and call createRequire(import.meta.url) at load time
// (`gedcom`, which would bloat and may break the Worker), or haven't been
// maintained for years (`parse-gedcom`, `read-gedcom`), and none write
// GEDCOM, so the line format is read and written here; it's small.

/** HEAD.SOUR of the files this wiki writes. */
export const OUR_SOURCE = 'FAMILY_WIKI'
/** On a family whose two parents aren't partners; only read back from our own files. */
export const NO_PARTNERSHIP = '_NOPARTNERSHIP'

export interface GedcomNode {
  tag: string
  xref?: string
  value: string
  /** 1-based line number, for messages. */
  line: number
  children: GedcomNode[]
}

const LINE = /^\s*(\d+)\s+(?:(@[^@]+@)\s+)?(\S+)(?:\s(.*))?$/

/** Parse GEDCOM text into its level-0 records. Unreadable lines are reported, not fatal. */
export function parseGedcom(text: string): { records: GedcomNode[]; badLines: number[] } {
  const records: GedcomNode[] = []
  const badLines: number[] = []
  const stack: GedcomNode[] = []
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/)
  lines.forEach((raw, i) => {
    if (!raw.trim()) return
    const match = LINE.exec(raw)
    if (!match) return badLines.push(i + 1)
    const level = Number(match[1])
    const tag = match[3].toUpperCase()
    // A value starting with "@" is written "@@" so it can't be read as a pointer.
    const value = (match[4] ?? '').replace(/^@@/, '@')
    const parent = stack[level - 1]
    if (level > 0 && !parent) return badLines.push(i + 1)

    if ((tag === 'CONC' || tag === 'CONT') && parent) {
      parent.value += (tag === 'CONT' ? '\n' : '') + value
      return
    }
    const node: GedcomNode = { tag, xref: match[2], value, line: i + 1, children: [] }
    if (level === 0) records.push(node)
    else parent.children.push(node)
    stack[level] = node
    stack.length = level + 1
  })
  return { records, badLines }
}

/** The first child with this tag (case-insensitive tags were upper-cased on reading). */
export const child = (node: GedcomNode | undefined, tag: string) => node?.children.find((c) => c.tag === tag)
export const childrenOf = (node: GedcomNode | undefined, tag: string) => node?.children.filter((c) => c.tag === tag) ?? []
export const valueOf = (node: GedcomNode | undefined, ...path: string[]) => {
  let at = node
  for (const tag of path) at = child(at, tag)
  return at?.value.trim() || undefined
}

/** GEDCOM 5.5.1 caps a line at 255 characters; longer values continue on CONC lines. */
const MAX_VALUE = 200

/** Writes GEDCOM lines, splitting long or multi-line values the standard way. */
export class GedcomWriter {
  private out: string[] = []

  /** A line with a text value (or none). */
  line(level: number, tag: string, value?: string | number | null, xref?: string) {
    const text = value == null ? '' : String(value)
    const [first, ...rest] = text.split(/\r\n|\r|\n/)
    this.chunked(`${level} ${xref ? `${xref} ` : ''}${tag}`, first, level + 1)
    for (const more of rest) this.chunked(`${level + 1} CONT`, more, level + 1)
    return this
  }

  /** A line pointing at a record (`1 HUSB @I1@`): not escaped like text. */
  pointer(level: number, tag: string, xref: string | undefined) {
    this.out.push(`${level} ${tag}${xref ? ` ${xref}` : ''}`)
    return this
  }

  /** One line, and CONC lines at `concLevel` for whatever doesn't fit. */
  private chunked(head: string, text: string, concLevel: number) {
    let rest = text
    do {
      // Never split next to a space: CONC joins without one, and some readers trim.
      let cut = Math.min(rest.length, MAX_VALUE)
      while (cut < rest.length && cut > 1 && (rest[cut] === ' ' || rest[cut - 1] === ' ')) cut--
      const piece = rest.slice(0, cut)
      // Text starting with "@" would read as a pointer: double it, as the standard says.
      this.out.push(`${head}${piece ? ` ${piece.startsWith('@') ? `@${piece}` : piece}` : ''}`)
      head = `${concLevel} CONC`
      rest = rest.slice(cut)
    } while (rest)
  }

  toString() {
    return this.out.join('\r\n') + '\r\n'
  }
}
