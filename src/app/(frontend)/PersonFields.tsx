import './forms.css'

import { useTranslations } from 'next-intl'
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
  const tc = useTranslations('common')
  return (
    <span>
      {children} <span className="optional">{tc('optional')}</span>
    </span>
  )
}

/**
 * The person form shared by "add a relative" and "edit details", as titled
 * sections. `full` adds the fields that matter less when first adding someone.
 */
export function PersonFields({ person, full = false }: { person?: Partial<Person>; full?: boolean }) {
  const t = useTranslations('forms.personFields')
  return (
    <>
      <section className="form-section">
        <h2>{t('name')}</h2>
        <div className="field-grid">
          <label>
            {t('givenName')}
            <input name="givenName" defaultValue={person?.givenName === 'Unknown' ? '' : person?.givenName ?? ''} />
          </label>
          <label>
            <Optional>{t('familyName')}</Optional>
            <input name="familyName" defaultValue={person?.familyName ?? ''} />
          </label>
          <label className="inline wide">
            <input type="checkbox" name="isPlaceholder" defaultChecked={Boolean(person?.isPlaceholder)} />{' '}
            {t('isPlaceholder')}
          </label>
          {full && (
            <label className="wide">
              <Optional>{t('displayName')}</Optional>
              <span className="hint">{t('displayNameHint')}</span>
              <input name="displayName" defaultValue={person?.displayName ?? ''} />
            </label>
          )}
          <label className="wide">
            <Optional>{t('nicknames')}</Optional>
            <span className="hint">{t('nicknamesHint')}</span>
            <input
              name="nicknames"
              placeholder={t('nicknamesPlaceholder')}
              defaultValue={(person?.nicknames ?? []).map((n) => n.name).join(', ')}
            />
          </label>
          <label className="wide">
            <span>{t('gender')}</span>
            <span className="hint">{t('genderHint')}</span>
            <select name="gender" defaultValue={person?.gender ?? 'unknown'}>
              <option value="male">{t('genders.male')}</option>
              <option value="female">{t('genders.female')}</option>
              <option value="unknown">{t('genders.unknown')}</option>
            </select>
          </label>
        </div>
      </section>

      <section className="form-section">
        <h2>{t('dates')}</h2>
        <p className="hint">{t('datesHint')}</p>
        <div className="field-grid">
          <label>
            <Optional>{t('born')}</Optional>
            <input name="birth" placeholder="1968" defaultValue={dateText(person?.birth)} />
          </label>
          <label>
            <Optional>{t('died')}</Optional>
            <input name="death" placeholder={t('diedPlaceholder')} defaultValue={dateText(person?.death)} />
          </label>
          <label className="inline wide">
            <input type="checkbox" name="isLiving" defaultChecked={person?.isLiving !== false} /> {t('isLiving')}
          </label>
          <label>
            <Optional>{t('birthOrder')}</Optional>
            <span className="hint">{t('birthOrderHint')}</span>
            <input name="birthOrder" type="number" inputMode="numeric" min={1} defaultValue={person?.birthOrder ?? ''} />
          </label>
        </div>
      </section>

      <section className="form-section">
        <h2>{t('placesAndWork')}</h2>
        <div className="field-grid">
          <label>
            <span>
              {t('nativePlace')} <span className="optional">{t('nativePlaceNote')}</span>
            </span>
            <input name="nativePlace" defaultValue={person?.nativePlace ?? ''} />
          </label>
          <label>
            <Optional>{t('livesIn')}</Optional>
            <input name="currentLocation" defaultValue={person?.currentLocation ?? ''} />
          </label>
          <label>
            <Optional>{t('occupation')}</Optional>
            <input name="occupation" defaultValue={person?.occupation ?? ''} />
          </label>
          {full && (
            <label>
              <Optional>{t('education')}</Optional>
              <input name="education" defaultValue={person?.education ?? ''} />
            </label>
          )}
        </div>
      </section>

      {full && (
        <>
          <section className="form-section">
            <h2>{t('contact')}</h2>
            <p className="hint">{t('contactHint')}</p>
            <div className="field-grid">
              <label>
                <Optional>{t('phone')}</Optional>
                <input name="phone" type="tel" defaultValue={person?.phone ?? ''} />
              </label>
              <label>
                <Optional>{t('email')}</Optional>
                <input name="email" type="email" defaultValue={person?.email ?? ''} />
              </label>
              <label className="wide">
                <Optional>{t('address')}</Optional>
                <textarea name="address" rows={2} defaultValue={person?.address ?? ''} />
              </label>
            </div>
          </section>

          <section className="form-section">
            <h2>{t('nakshatramAndRasi')}</h2>
            <div className="field-grid">
              <label>
                <Optional>{t('nakshatram')}</Optional>
                <select name="nakshatram" defaultValue={person?.nakshatram ?? ''}>
                  <option value="">{t('notRecorded')}</option>
                  {NAKSHATRA_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <Optional>{t('rasi')}</Optional>
                <select name="rasi" defaultValue={person?.rasi ?? ''}>
                  <option value="">{t('notRecorded')}</option>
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
