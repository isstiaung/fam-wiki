import type { FamilyData, ViewerRole } from './types'

/**
 * The relationships a viewer may see. Admins see the full record. Members get
 * the neutral view (docs/spec.md §5): adoptive and step parents appear as plain
 * parents, the birth parents an adoption replaces are hidden, and
 * partnerships that ended in divorce or separation are hidden.
 *
 * Everything downstream (kinship labels, tree, relationship lists) must read
 * from this so a hidden relationship can't leak through a label.
 */
export function visibleFamily(data: FamilyData, role: ViewerRole): FamilyData {
  if (role === 'admin') return data

  const gender = new Map(data.people.map((p) => [p.id, p.gender]))
  const adoptive = new Map<string, string[]>()
  for (const l of data.parentLinks) {
    if (l.kind === 'adoptive') adoptive.set(l.childId, [...(adoptive.get(l.childId) ?? []), l.parentId])
  }

  // An adoption replaces the birth parent(s) it stands in for: both when there
  // are two adoptive parents, otherwise the birth parent of the same gender.
  // A step-parent adoption keeps the birth mother or father who raised them.
  const replaced = (childId: string, birthParentId: string) => {
    const adopters = adoptive.get(childId)
    if (!adopters) return false
    if (adopters.length >= 2) return true
    const g = gender.get(birthParentId)
    return adopters.some((a) => gender.get(a) === g && g !== 'unknown')
  }

  return {
    people: data.people,
    parentLinks: data.parentLinks.filter(
      (l) => !(l.kind === 'biological' && replaced(l.childId, l.parentId)),
    ),
    partnerships: data.partnerships.filter(
      (p) => p.endReason !== 'divorce' && p.endReason !== 'separation',
    ),
  }
}
