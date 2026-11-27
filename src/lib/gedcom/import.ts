import { NAKSHATRA_OPTIONS, optionValue, RASI_OPTIONS } from '@/lib/family/traditional'
import type { FuzzyDate, Gender, ParentKind, PartnershipEnd } from '@/lib/family/types'
import { checkAncestry, OLDEST_LIVING, type ImportPerson, type ImportPlan } from '@/lib/import/plan'
import { IMPORT_FIELDS } from '@/lib/import/values'
import type { LibTranslator } from '@/lib/translator'
import { fromGedcomDate } from './dates'
import { child, childrenOf, NO_PARTNERSHIP, OUR_SOURCE, parseGedcom, valueOf, type GedcomNode } from './lines'

// A GEDCOM file (from Ancestry, MyHeritage, Gramps, FamilySearch… or this
// wiki) turned into the same import plan as the spreadsheet, so it goes
// through the same check, preview, import and undo (src/lib/import/*).
// Reads GEDCOM 5.5.1 and the parts of 7.0 that are the same.

const REL: Record<string, ParentKind> = {
  natural: 'biological',
  birth: 'biological',
  biological: 'biological',
  adopted: 'adoptive',
  step: 'step',
  foster: 'guardian',
  guardian: 'guardian',
}
const relKind = (value: string | undefined): ParentKind | undefined => (value ? REL[value.trim().toLowerCase()] : undefined)

/** "Ravi /Kumar/" → given "Ravi", surname "Kumar". */
function splitName(value: string) {
  const match = /^([^/]*)(?:\/([^/]*)\/?)?(.*)$/.exec(value) ?? []
  return {
    given: [match[1], match[3]].map((s) => (s ?? '').trim()).filter(Boolean).join(' '),
    surname: (match[2] ?? '').trim(),
  }
}

/** What a GEDCOM file carries (no display name, phone or email), for re-imports. */
const GEDCOM_FIELDS = IMPORT_FIELDS.filter((f) => !['displayName', 'phone', 'email'].includes(f))

const plainName = (value: string) => value.replace(/\//g, ' ').replace(/\s+/g, ' ').trim()

export function planGedcom(text: string, t: LibTranslator, now = new Date()): ImportPlan {
  const plan: ImportPlan = { people: [], parentLinks: [], partnerships: [], errors: [], warnings: [], fields: GEDCOM_FIELDS }
  const { records, badLines } = parseGedcom(text)
  const head = records.find((r) => r.tag === 'HEAD')
  if (!head) {
    plan.errors.push(t('gedcom.notGedcom'))
    return plan
  }
  if (badLines.length) plan.warnings.push(t('gedcom.badLines', { count: badLines.length, line: String(badLines[0]) }))
  if (/ANSEL/i.test(valueOf(head, 'CHAR') ?? '')) plan.warnings.push(t('gedcom.ansel'))
  // Our own underscore tags mean what we meant only in our own files.
  const ours = valueOf(head, 'SOUR') === OUR_SOURCE

  const where = (node: GedcomNode) => t('gedcom.where', { line: String(node.line), xref: node.xref ?? node.tag })
  const date = (event: GedcomNode | undefined, owner: GedcomNode): FuzzyDate | null => {
    const value = valueOf(event, 'DATE')
    if (!value) return null
    const read = fromGedcomDate(value)
    if (!read.date) plan.warnings.push(t('gedcom.unreadableDate', { where: where(owner), value }))
    else if (read.lossy) plan.warnings.push(t('gedcom.vagueDate', { where: where(owner), value }))
    return read.date
  }

  const individuals = records.filter((r) => r.tag === 'INDI' && r.xref)
  const byXref = new Map(individuals.map((r) => [r.xref!, r]))
  for (const indi of individuals) plan.people.push(person(indi))
  if (!plan.people.length) plan.errors.push(t('gedcom.noPeople'))

  function person(indi: GedcomNode): ImportPerson {
    const names = childrenOf(indi, 'NAME')
    const main = names[0]
    const split = splitName(main?.value ?? '')
    const given = valueOf(main, 'GIVN') ?? split.given
    const surname = valueOf(main, 'SURN') ?? split.surname
    const nicknames = new Set<string>()
    for (const name of names) {
      for (const nick of (valueOf(name, 'NICK') ?? '').split(',')) if (nick.trim()) nicknames.add(nick.trim())
      if (name !== main && /aka|nick|also/i.test(valueOf(name, 'TYPE') ?? '') && plainName(name.value)) nicknames.add(plainName(name.value))
    }

    const sex = valueOf(indi, 'SEX')?.toUpperCase()
    const gender: Gender = sex === 'M' ? 'male' : sex === 'F' ? 'female' : 'unknown'
    const birthEvent = child(indi, 'BIRT')
    const deathEvent = child(indi, 'DEAT')
    const birth = date(birthEvent, indi)
    const death = date(deathEvent, indi)
    const bornYear = birth ? Number(birth.value.slice(0, 4)) : undefined
    // Born longer ago than anyone lives, with no death recorded: taken to have died (as in the spreadsheet import).
    const isLiving = !deathEvent && !(bornYear && bornYear < now.getUTCFullYear() - OLDEST_LIVING)

    const events = childrenOf(indi, 'EVEN')
    const native = events.find((e) => /native/i.test(valueOf(e, 'TYPE') ?? ''))
    const residences = childrenOf(indi, 'RESI').filter((r) => valueOf(r, 'PLAC'))
    const traditional = (tag: string, options: { value: string }[], column: string) => {
      const value = valueOf(indi, tag)
      if (!value) return undefined
      const v = optionValue(value)
      if (options.some((o) => o.value === v)) return v
      plan.warnings.push(t('import.unknownOption', { where: where(indi), value, column }))
      return undefined
    }
    const order = Number(valueOf(indi, '_BIRTHORDER'))

    return {
      key: indi.xref!,
      row: indi.line,
      // Nameless people (common for unknown ancestors) come in as placeholders.
      givenName: given || 'Unknown',
      familyName: surname || undefined,
      nicknames: [...nicknames],
      gender,
      birth,
      death,
      birthOrder: Number.isInteger(order) && order >= 1 ? order : undefined,
      isLiving,
      nativePlace: valueOf(native, 'PLAC') ?? valueOf(birthEvent, 'PLAC'),
      currentLocation: isLiving ? valueOf(residences.at(-1), 'PLAC') : undefined,
      occupation: valueOf(indi, 'OCCU'),
      education: valueOf(indi, 'EDUC'),
      nakshatram: traditional('_NAKSHATRAM', NAKSHATRA_OPTIONS, 'nakshatram'),
      rasi: traditional('_RASI', RASI_OPTIONS, 'rasi'),
      isPlaceholder: valueOf(indi, '_PLACEHOLDER') === 'Y' || (!given && !surname) || undefined,
    }
  }

  const links = new Set<string>()
  const pairs = new Set<string>()
  const pointer = (node: GedcomNode | undefined, owner: GedcomNode) => {
    const xref = node?.value.trim()
    if (!xref) return undefined
    if (byXref.has(xref)) return xref
    plan.warnings.push(t('gedcom.missingPerson', { where: where(owner), xref }))
    return undefined
  }

  for (const fam of records.filter((r) => r.tag === 'FAM')) {
    // Usually a HUSB and a WIFE; some apps write a same-sex couple as two HUSB or two WIFE lines.
    const parents: { key: string; rel: '_FREL' | '_MREL' }[] = []
    for (const [tag, rel] of [
      ['HUSB', '_FREL'],
      ['WIFE', '_MREL'],
    ] as const) {
      for (const node of childrenOf(fam, tag)) {
        const key = pointer(node, fam)
        if (key && !parents.some((p) => p.key === key)) parents.push({ key, rel })
      }
    }
    // More than two can't be told apart as a couple: each is still the children's parent.
    if (parents.length > 2) plan.warnings.push(t('gedcom.tooManyParents', { where: where(fam) }))

    for (const chil of childrenOf(fam, 'CHIL')) {
      const childKey = pointer(chil, fam)
      if (!childKey) continue
      // The pedigree the child's own record gives for this family, if any.
      const famc = childrenOf(byXref.get(childKey), 'FAMC').find((f) => f.value.trim() === fam.xref)
      const pedigree = relKind(valueOf(famc, 'PEDI'))
      for (const { key: parentKey, rel } of parents) {
        if (parentKey === childKey) continue
        const key = `${parentKey}>${childKey}`
        if (links.has(key)) continue
        links.add(key)
        plan.parentLinks.push({ parentKey, childKey, kind: relKind(valueOf(chil, rel)) ?? pedigree ?? 'biological' })
      }
    }

    // Two parents are a couple, unless our own export said they aren't partners.
    if (parents.length === 2 && !(ours && valueOf(fam, NO_PARTNERSHIP) === 'Y')) {
      const [husb, wife] = parents.map((p) => p.key)
      const pair = [husb, wife].sort().join('|')
      if (pairs.has(pair)) {
        plan.warnings.push(t('gedcom.samePartners', { where: where(fam) }))
        continue
      }
      pairs.add(pair)
      const divorce = child(fam, 'DIV') ?? child(fam, 'ANUL')
      const separation =
        child(fam, '_SEPR') ?? childrenOf(fam, 'EVEN').find((e) => /separat/i.test(valueOf(e, 'TYPE') ?? ''))
      const ending = divorce ?? separation
      const endReason: PartnershipEnd | undefined = divorce ? 'divorce' : separation ? 'separation' : undefined
      plan.partnerships.push({
        aKey: husb,
        bKey: wife,
        start: date(child(fam, 'MARR'), fam),
        end: ending ? date(ending, fam) : null,
        endReason,
      })
    }
  }

  checkAncestry(plan, t, (p) => where(byXref.get(p.key)!))
  return plan
}
