/**
 * Client-safe helpers for the order pages: product variants (port of
 * orderVariantPicker.js) and a ranked, typo-tolerant search (replaces the old
 * Fuse.js-based fuzzySearch.js without adding a dependency).
 */

import type { CartVariant } from './cart'

export interface VariantBase {
  name: string
  brand: string
  vendor: string
  catalog: string
  alternates: { brand?: string | null; vendor?: string | null; catalog_number?: string | null }[]
}

export function primaryVariant(base: Pick<VariantBase, 'brand' | 'vendor' | 'catalog'>): CartVariant {
  return { label: 'Primary', brand: base.brand || '', vendor: base.vendor || '', catalog: base.catalog || '', isPrimary: true }
}

/** Primary first, then "Alternate 1", "Alternate 2", … */
export function variantOptions(base: VariantBase): CartVariant[] {
  return [
    primaryVariant(base),
    ...(base.alternates || []).map((alt, i) => ({
      label: `Alternate ${i + 1}`,
      brand: alt.brand || '',
      vendor: alt.vendor || '',
      catalog: alt.catalog_number || '',
      isPrimary: false,
    })),
  ]
}

export function formatMoney(n: unknown): string {
  return '$' + (Number(n) || 0).toFixed(2)
}

// ─────────────────────────────────────────────
// Ranked fuzzy search
// ─────────────────────────────────────────────

function normalize(v: unknown): string {
  return (v == null ? '' : String(v)).toLowerCase().trim()
}

/** Edit distance counting adjacent transpositions as one edit (OSA); returns cap+1 once exceeded. */
function editDistance(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 1)
      d[i][j] = v
      if (v < rowMin) rowMin = v
    }
    if (rowMin > cap) return cap + 1
  }
  return d[a.length][b.length]
}

/** How far a query token is from the closest word (or word prefix) in a text; null if too far. */
function tokenDistance(token: string, words: string[]): number | null {
  const cap = token.length <= 2 ? 0 : token.length <= 5 ? 1 : 2
  let best: number | null = null
  for (const w of words) {
    if (w.includes(token)) return 0
    if (cap === 0) continue
    const d = Math.min(editDistance(token, w, cap), editDistance(token, w.slice(0, token.length), cap))
    if (d <= cap && (best === null || d < best)) best = d
  }
  return best
}

/**
 * Build a ranked matcher over records `{ key, text }`. The returned function
 * gives `null` for an empty query (no ranking — show everything), otherwise
 * `{ order, set }` best-first. Substring hits always match and rank ahead of
 * fuzzy (typo-tolerant) hits; earlier positions rank first.
 */
export function createRankedFilter<K>(records: { key: K; text: string }[]) {
  const list = records.map((r) => {
    const text = normalize(r.text)
    return { key: r.key, text, words: text.split(/[^a-z0-9#.-]+/).filter(Boolean) }
  })
  return (query: string): { order: K[]; set: Set<K> } | null => {
    const q = normalize(query)
    if (!q) return null
    const tokens = q.split(/\s+/).filter(Boolean)
    const hits: { key: K; score: number }[] = []
    for (const r of list) {
      const pos = r.text.indexOf(q)
      if (pos !== -1) {
        hits.push({ key: r.key, score: pos / 1000 })
        continue
      }
      let total = 0
      let ok = true
      for (const t of tokens) {
        const d = tokenDistance(t, r.words)
        if (d === null) {
          ok = false
          break
        }
        total += d
      }
      if (ok) hits.push({ key: r.key, score: 1 + total })
    }
    hits.sort((a, b) => a.score - b.score)
    const order = hits.map((h) => h.key)
    return { order, set: new Set(order) }
  }
}
