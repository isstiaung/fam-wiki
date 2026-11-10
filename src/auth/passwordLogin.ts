/**
 * Production is Google sign-in only. Accounts still have passwords (the admin
 * panel asks for one when inviting), but those mustn't open the live site:
 * dev logins could arrive in a restored backup, and invitation passwords are
 * typed by an admin. ALLOW_PASSWORD_LOGIN=true overrides it, e.g. for a
 * deploy without Google sign-in set up yet.
 */
export const passwordLoginAllowed = (env: Record<string, string | undefined> = process.env) =>
  env.NODE_ENV !== 'production' || env.ALLOW_PASSWORD_LOGIN === 'true'
