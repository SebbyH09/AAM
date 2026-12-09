/**
 * Ranked, typo-tolerant search over a fixed list (stands in for the old
 * fuzzySearch.js / Fuse.js helper, without a new dependency).
 * Returns null for an empty query (show everything in original order),
 * otherwise the matching keys best-first: substring hits first (earlier
 * position wins), then rows containing every word, then close fuzzy matches.
 */

function normalize(v: unknown): string {
  return (v == null ? '' : String(v)).toLowerCase().trim()
}

/** Levenshtein distance, capped early when it exceeds `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      rowMin = Math.min(rowMin, cur[j])
    }
    if (rowMin > max) return max + 1
    prev = cur
  }
  return prev[b.length]
}

/** Best fuzzy score (0 = exact) of a query word against any word in the text, or null. */
function wordScore(word: string, textWords: string[]): number | null {
  const max = word.length <= 3 ? 0 : word.length <= 6 ? 1 : 2
  let best: number | null = null
  for (const tw of textWords) {
    if (tw.includes(word)) return 0
    const prefix = tw.slice(0, word.length + 1)
    const d = Math.min(editDistance(word, tw, max), editDistance(word, prefix, max), editDistance(word, tw.slice(0, word.length), max))
    if (d <= max && (best === null || d < best)) best = d
  }
  return best
}

export function rankedSearch<K>(records: { key: K; text: string }[], query: string): K[] | null {
  const q = normalize(query)
  if (!q) return null
  const words = q.split(/\s+/).filter(Boolean)
  const scored: { key: K; score: number }[] = []
  for (const r of records) {
    const text = normalize(r.text)
    const pos = text.indexOf(q)
    if (pos !== -1) {
      scored.push({ key: r.key, score: -1 + Math.min(pos, 9999) / 10000 })
      continue
    }
    const textWords = text.split(/[\s\-_/,.()]+/).filter(Boolean)
    let total = 0
    let ok = true
    for (const w of words) {
      const s = wordScore(w, textWords)
      if (s === null) {
        ok = false
        break
      }
      total += s
    }
    if (ok) scored.push({ key: r.key, score: total })
  }
  return scored.sort((a, b) => a.score - b.score).map((s) => s.key)
}
