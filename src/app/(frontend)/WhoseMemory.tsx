'use client'

import React, { useState } from 'react'

import { PeoplePicker, type PickerPerson } from './PeoplePicker'

/**
 * "Mine" or someone else's, e.g. a story Paati told on WhatsApp. Choosing
 * someone else asks who, and submits them as `sourcePerson`.
 */
export function WhoseMemory({ people }: { people: PickerPerson[] }) {
  const [theirs, setTheirs] = useState(false)
  return (
    <fieldset className="people-picker">
      <legend>Whose memory is it?</legend>
      <div className="choices">
        <label className="choice">
          <input type="radio" name="whose" value="mine" checked={!theirs} onChange={() => setTheirs(false)} />
          <span>
            <strong>Mine</strong>
            <span className="hint">Something I remember or know.</span>
          </span>
        </label>
        <label className="choice">
          <input type="radio" name="whose" value="theirs" checked={theirs} onChange={() => setTheirs(true)} />
          <span>
            <strong>Someone else’s</strong>
            <span className="hint">They told me, and I’m sharing it for them.</span>
          </span>
        </label>
      </div>
      {theirs && (
        <PeoplePicker
          name="sourcePerson"
          legend="Who told it?"
          hint="It will say it’s their memory, shared by you."
          people={people}
          multiple={false}
          required
          requiredMessage="Choose who told it."
        />
      )}
    </fieldset>
  )
}
