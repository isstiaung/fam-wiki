export type Gender = 'male' | 'female' | 'unknown'

export type DatePrecision = 'day' | 'month' | 'year' | 'decade'

/**
 * A date we may only partly know. `value` is an ISO-style partial date:
 * "1968", "1968-04" or "1968-04-12". A decade is stored as its first year ("1960").
 */
export interface FuzzyDate {
  value: string
  precision: DatePrecision
  circa?: boolean | null
}

export interface PersonNode {
  id: string
  gender: Gender
  birth?: FuzzyDate | null
  /** 1 = eldest among the children of the same parents. */
  birthOrder?: number | null
}

export type ParentKind = 'biological' | 'adoptive' | 'step' | 'guardian'

export interface ParentLink {
  parentId: string
  childId: string
  kind: ParentKind
}

export type PartnershipEnd = 'death' | 'divorce' | 'separation'

export interface Partnership {
  aId: string
  bId: string
  endReason?: PartnershipEnd | null
}

export interface FamilyData {
  people: PersonNode[]
  parentLinks: ParentLink[]
  partnerships: Partnership[]
}

export type ViewerRole = 'admin' | 'member'
