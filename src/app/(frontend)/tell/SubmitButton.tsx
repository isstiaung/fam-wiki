'use client'

import React from 'react'
import { useFormStatus } from 'react-dom'

/**
 * A submit button that says what's happening while the form's action runs.
 * Reading with Claude can take a minute or two, all in the one request.
 */
export function SubmitButton({ label, pendingLabel, disabled }: { label: string; pendingLabel: string; disabled?: boolean }) {
  const { pending } = useFormStatus()
  return (
    <>
      <button type="submit" className="button" disabled={disabled || pending}>
        {label}
      </button>
      {pending && (
        <span className="hint" role="status">
          {pendingLabel}
        </span>
      )}
    </>
  )
}
