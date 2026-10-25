/**
 * Dates are shown in the family's time zone, not the server's (Workers run
 * in UTC, so a post made after midnight in India would show the day before).
 */
const timeZone = () => process.env.DISPLAY_TIMEZONE || 'Asia/Kolkata'

/** "25 Oct 2026" */
export const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: timeZone() })

/** "25 Oct 2026, 20:15" */
export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: timeZone() })
