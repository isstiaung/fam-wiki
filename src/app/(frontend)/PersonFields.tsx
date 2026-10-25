import React from 'react'

import { NAKSHATRA_OPTIONS, RASI_OPTIONS } from '@/lib/family/traditional'
import type { Person } from '@/payload-types'

const dateText = (d?: { value?: string | null; precision?: string | null; circa?: boolean | null } | null) => {
  if (!d?.value) return ''
  const value = d.precision === 'decade' ? `${d.value}s` : d.value
  return d.circa ? `c. ${value}` : value
}

/** The person form shared by "add a relative" and "edit details". */
export function PersonFields({ person, full = false }: { person?: Partial<Person>; full?: boolean }) {
  return (
    <>
      <label>
        Given name
        <input name="givenName" defaultValue={person?.givenName === 'Unknown' ? '' : person?.givenName ?? ''} />
      </label>
      <label className="inline">
        <input type="checkbox" name="isPlaceholder" defaultChecked={Boolean(person?.isPlaceholder)} /> We don’t
        know their name
      </label>
      <label>
        Family name or initial (optional)
        <input name="familyName" defaultValue={person?.familyName ?? ''} />
      </label>
      {full && (
        <label>
          Name to show (optional — defaults to the names above)
          <input name="displayName" defaultValue={person?.displayName ?? ''} />
        </label>
      )}
      <label>
        What people call them (comma separated, optional)
        <input
          name="nicknames"
          placeholder="Thatha, Kutty"
          defaultValue={(person?.nicknames ?? []).map((n) => n.name).join(', ')}
        />
      </label>
      <label>
        Gender (needed for relationship names like periyappa vs periyamma)
        <select name="gender" defaultValue={person?.gender ?? 'unknown'}>
          <option value="male">Male</option>
          <option value="female">Female</option>
          <option value="unknown">Don’t know</option>
        </select>
      </label>
      <label>
        Born (optional)
        <input name="birth" placeholder="1968, 1968-04, 1960s or c. 1968" defaultValue={dateText(person?.birth)} />
      </label>
      <label>
        Position among their brothers and sisters (1 = eldest, optional)
        <input name="birthOrder" type="number" min={1} defaultValue={person?.birthOrder ?? ''} />
      </label>
      <label className="inline">
        <input type="checkbox" name="isLiving" defaultChecked={person?.isLiving !== false} /> Still living
      </label>
      <label>
        Died (optional)
        <input name="death" placeholder="1998 or c. 1998" defaultValue={dateText(person?.death)} />
      </label>
      <label>
        Native place (oor, optional)
        <input name="nativePlace" defaultValue={person?.nativePlace ?? ''} />
      </label>
      <label>
        Lives in (optional)
        <input name="currentLocation" defaultValue={person?.currentLocation ?? ''} />
      </label>
      <label>
        Occupation (optional)
        <input name="occupation" defaultValue={person?.occupation ?? ''} />
      </label>
      {full && (
        <>
          <label>
            Education (optional)
            <input name="education" defaultValue={person?.education ?? ''} />
          </label>
          <label>
            Phone (optional)
            <input name="phone" type="tel" defaultValue={person?.phone ?? ''} />
          </label>
          <label>
            Email (optional)
            <input name="email" type="email" defaultValue={person?.email ?? ''} />
          </label>
          <label>
            Address (optional)
            <textarea name="address" rows={2} defaultValue={person?.address ?? ''} />
          </label>
          <label>
            Nakshatram (optional)
            <select name="nakshatram" defaultValue={person?.nakshatram ?? ''}>
              <option value="">—</option>
              {NAKSHATRA_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Rasi (optional)
            <select name="rasi" defaultValue={person?.rasi ?? ''}>
              <option value="">—</option>
              {RASI_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    </>
  )
}
