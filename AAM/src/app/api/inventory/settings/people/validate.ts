import type { InvPerson } from '@/types/inventory'
import { EMAIL_RE, listAccountEmails } from '../helpers'

/** Trim and collapse whitespace, as the old app did. */
export function normalizeName(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : ''
}

/**
 * Validate an optional login email to link to a person. Empty = unlink.
 * When the service role key is configured the email must belong to an
 * existing Supabase user; it may only be linked to one name.
 */
export async function validateEmailLink(
  raw: unknown,
  people: InvPerson[],
  personId: string | null,
): Promise<{ email: string | null } | { error: string }> {
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (!email) return { email: null }
  if (!EMAIL_RE.test(email)) return { error: 'Please enter a valid email address' }
  const accounts = await listAccountEmails()
  if (accounts && !accounts.includes(email)) return { error: 'No user account has that email' }
  const taken = people.find((p) => p.email?.toLowerCase() === email && p.id !== personId)
  if (taken) return { error: `${email} is already linked to ${taken.name}` }
  return { email }
}
