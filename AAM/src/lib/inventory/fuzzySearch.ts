/**
 * Typo-tolerant search helpers (port of public/JS/fuzzySearch.js).
 *
 * The old app used Fuse.js from a CDN with `threshold: 0.4, ignoreLocation: true`.
 * This is a dependency-free equivalent: a record matches when the query is
 * within `threshold × query length` edits of some substring of its text
 * (approximate substring matching, the same measure Fuse's bitap search uses
 * when location is ignored). Exact substring hits always match, so fuzzy
 * matching only ever adds results.
 */

const DEFAULT_THRESHOLD = 0.4

export interface FuzzyRecord<K> {
  key: K
  text: string
}

export interface FuzzyOptions {
  /** 0 = exact only, 1 = match anything. Default 0.4. */
  threshold?: number
}

function normalize(value: unknown): string {
  return (value == null ? '' : String(value)).toLowerCase().trim()
}

/**
 * Smallest edit distance between `pattern` and any substring of `text`
 * (Sellers' algorithm). Stops early once an exact hit is found.
 */
export function substringEditDistance(pattern: string, text: string): number {
  const m = pattern.length
  if (m === 0) return 0
  let prev = new Int32Array(m + 1)
  let cur = new Int32Array(m + 1)
  for (let i = 0; i <= m; i++) prev[i] = i
  let best = m
  for (let j = 0; j < text.length; j++) {
    const c = text.charCodeAt(j)
    cur[0] = 0
    for (let i = 1; i <= m; i++) {
      const sub = prev[i - 1] + (pattern.charCodeAt(i - 1) === c ? 0 : 1)
      const del = prev[i] + 1
      const ins = cur[i - 1] + 1
      cur[i] = sub < del ? (sub < ins ? sub : ins) : del < ins ? del : ins
    }
    if (cur[m] < best) {
      best = cur[m]
      if (best === 0) return 0
    }
    const t = prev
    prev = cur
    cur = t
  }
  return best
}

/** Fuzzy score of a query against a text: 0 = exact, 1 = nothing alike. */
export function fuzzyScore(query: string, text: string): number {
  const q = normalize(query)
  if (!q) return 0
  return substringEditDistance(q, normalize(text)) / q.length
}

/**
 * Build a reusable matcher over a fixed set of records.
 * Returns query → Set of keys whose text matches. An empty query matches all.
 */
export function createFuzzyFilter<K>(records: FuzzyRecord<K>[], options?: FuzzyOptions): (query: string) => Set<K> {
  const list = records.map((r) => ({ key: r.key, text: normalize(r.text) }))
  const threshold = options?.threshold ?? DEFAULT_THRESHOLD
  return (query: string) => {
    const q = normalize(query)
    const result = new Set<K>()
    for (const r of list) {
      if (q === '' || r.text.includes(q) || substringEditDistance(q, r.text) / q.length <= threshold) {
        result.add(r.key)
      }
    }
    return result
  }
}

export interface RankedResult<K> {
  /** Matching keys, best first. */
  order: K[]
  set: Set<K>
}

/**
 * Build a reusable ranked matcher. Returns query → null for an empty query
 * (no ranking; keep the original order), otherwise matches best-first:
 * substring hits ahead of fuzzy-only hits, earlier position first among
 * substring hits, closer match first among fuzzy hits.
 */
export function createRankedFuzzyFilter<K>(
  records: FuzzyRecord<K>[],
  options?: FuzzyOptions,
): (query: string) => RankedResult<K> | null {
  const list = records.map((r) => ({ key: r.key, text: normalize(r.text) }))
  const threshold = options?.threshold ?? DEFAULT_THRESHOLD
  return (query: string) => {
    const q = normalize(query)
    if (q === '') return null
    const ranked: { key: K; score: number }[] = []
    for (const r of list) {
      const pos = r.text.indexOf(q)
      if (pos !== -1) {
        ranked.push({ key: r.key, score: -1 + Math.min(pos, 9999) / 10000 })
        continue
      }
      const score = substringEditDistance(q, r.text) / q.length
      if (score <= threshold) ranked.push({ key: r.key, score })
    }
    ranked.sort((a, b) => a.score - b.score)
    return { order: ranked.map((x) => x.key), set: new Set(ranked.map((x) => x.key)) }
  }
}
