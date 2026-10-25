import './forms.css'

import React from 'react'

import { NAKSHATRA_OPTIONS, RASI_OPTIONS } from '@/lib/family/traditional'
import type { Person } from '@/payload-types'

const dateText = (d?: { value?: string | null; precision?: string | null; circa?: boolean | null } | null) => {
  if (!d?.value) return ''
  const value = d.precision === 'decade' ? `${d.value}s` : d.value
  return d.circa ? `c. ${value}` : value
}

/** "Born (optional)", with the "(optional)" quieter. Wrapped so it stays on one line in the label. */
function Optional({ children }: { children: React.ReactNode }) {
  return (
    <span>
      {children} <span className="optional">(optional)</span>
    </span>
  )
}

/**
 * The person form shared by "add a relative" and "edit details", as titled
 * sections. `full` adds the fields that matter less when first adding someone.
 */
export function PersonFields({ person, full = false }: { person?: Partial<Person>; full?: boolean }) {
  return (
    <>
      <section className="form-section">
        <h2>Name</h2>
        <div className="field-grid">
          <label>
            Given name
            <input name="givenName" defaultValue={person?.givenName === 'Unknown' ? '' : person?.givenName ?? ''} />
          </label>
          <label>
            <Optional>Family name or initial</Optional>
            <input name="familyName" defaultValue={person?.familyName ?? ''} />
          </label>
          <label className="inline wide">
            <input type="checkbox" name="isPlaceholder" defaultChecked={Boolean(person?.isPlaceholder)} /> We don’t
            know their name
          </label>
          {full && (
            <label className="wide">
              <Optional>Name to show</Optional>
              <span className="hint">Leave empty to use the names above.</span>
              <input name="displayName" defaultValue={person?.displayName ?? ''} />
            </label>
          )}
          <label className="wide">
            <Optional>What people call them</Optional>
            <span className="hint">Separate several with commas.</span>
            <input
              name="nicknames"
              placeholder="Thatha, Kutty"
              defaultValue={(person?.nicknames ?? []).map((n) => n.name).join(', ')}
            />
          </label>
          <label className="wide">
            <span>Gender</span>
            <span className="hint">Needed for relationship names, like periyappa or periyamma.</span>
            <select name="gender" defaultValue={person?.gender ?? 'unknown'}>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="unknown">Don’t know</option>
            </select>
          </label>
        </div>
      </section>

      <section className="form-section">
        <h2>Dates</h2>
        <p className="hint">A year is fine. Write 1968-04-12, 1968-04, 1968, 1960s or c. 1968.</p>
        <div className="field-grid">
          <label>
            <Optional>Born</Optional>
            <input name="birth" placeholder="1968" defaultValue={dateText(person?.birth)} />
          </label>
          <label>
            <Optional>Died</Optional>
            <input name="death" placeholder="c. 1998" defaultValue={dateText(person?.death)} />
          </label>
          <label className="inline wide">
            <input type="checkbox" name="isLiving" defaultChecked={person?.isLiving !== false} /> Still living
          </label>
          <label>
            <Optional>Birth order</Optional>
            <span className="hint">1 for the eldest of their brothers and sisters.</span>
            <input name="birthOrder" type="number" min={1} defaultValue={person?.birthOrder ?? ''} />
          </label>
        </div>
      </section>

      <section className="form-section">
        <h2>Places and work</h2>
        <div className="field-grid">
          <label>
            <span>
              Native place <span className="optional">(oor, optional)</span>
            </span>
            <input name="nativePlace" defaultValue={person?.nativePlace ?? ''} />
          </label>
          <label>
            <Optional>Lives in</Optional>
            <input name="currentLocation" defaultValue={person?.currentLocation ?? ''} />
          </label>
          <label>
            <Optional>Occupation</Optional>
            <input name="occupation" defaultValue={person?.occupation ?? ''} />
          </label>
          {full && (
            <label>
              <Optional>Education</Optional>
              <input name="education" defaultValue={person?.education ?? ''} />
            </label>
          )}
        </div>
      </section>

      {full && (
        <>
          <section className="form-section">
            <h2>Contact</h2>
            <p className="hint">Phone and email show on their page while they’re living.</p>
            <div className="field-grid">
              <label>
                <Optional>Phone</Optional>
                <input name="phone" type="tel" defaultValue={person?.phone ?? ''} />
              </label>
              <label>
                <Optional>Email</Optional>
                <input name="email" type="email" defaultValue={person?.email ?? ''} />
              </label>
              <label className="wide">
                <Optional>Address</Optional>
                <textarea name="address" rows={2} defaultValue={person?.address ?? ''} />
              </label>
            </div>
          </section>

          <section className="form-section">
            <h2>Nakshatram and rasi</h2>
            <div className="field-grid">
              <label>
                <Optional>Nakshatram</Optional>
                <select name="nakshatram" defaultValue={person?.nakshatram ?? ''}>
                  <option value="">Not recorded</option>
                  {NAKSHATRA_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <Optional>Rasi</Optional>
                <select name="rasi" defaultValue={person?.rasi ?? ''}>
                  <option value="">Not recorded</option>
                  {RASI_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>
        </>
      )}
    </>
  )
}
