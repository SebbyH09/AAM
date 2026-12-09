'use client'

/** fetch() JSON helper for the inventory item API routes; throws with the server's message. */
export async function itemsApi<T = { message?: string }>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { message?: string }).message || `Server error: ${res.status}`)
  return data as T
}
