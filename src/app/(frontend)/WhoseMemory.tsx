'use client'

import { useTranslations } from 'next-intl'
import React, { useState } from 'react'

import { PeoplePicker, type PickerPerson } from './PeoplePicker'

/**
 * "Mine" or someone else's, e.g. a story Paati told on WhatsApp. Choosing
 * someone else asks who, and submits them as `sourcePerson`.
 */
export function WhoseMemory({ people }: { people: PickerPerson[] }) {
  const t = useTranslations('forms.whoseMemory')
  const [theirs, setTheirs] = useState(false)
  return (
    <fieldset className="people-picker">
      <legend>{t('legend')}</legend>
      <div className="choices">
        <label className="choice">
          <input type="radio" name="whose" value="mine" checked={!theirs} onChange={() => setTheirs(false)} />
          <span>
            <strong>{t('mine')}</strong>
            <span className="hint">{t('mineHint')}</span>
          </span>
        </label>
        <label className="choice">
          <input type="radio" name="whose" value="theirs" checked={theirs} onChange={() => setTheirs(true)} />
          <span>
            <strong>{t('theirs')}</strong>
            <span className="hint">{t('theirsHint')}</span>
          </span>
        </label>
      </div>
      {theirs && (
        <PeoplePicker
          name="sourcePerson"
          legend={t('whoTold')}
          hint={t('whoToldHint')}
          people={people}
          multiple={false}
          required
          requiredMessage={t('whoToldRequired')}
        />
      )}
    </fieldset>
  )
}
