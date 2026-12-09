'use client'

// Dependency-free SVG charts for the Analytics page: line/area with a
// crosshair tooltip, horizontal bars (single or grouped), and a donut.
// Each chart measures its container so text stays crisp at any width.

import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

/** Categorical slots, assigned in this fixed order (validated for colour-blind separation). */
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
export const OTHER_COLOR = '#a3a3a3'
export const STATUS = { good: '#0aac23', warning: '#fbb315', serious: '#f18a59', critical: '#dc3c3d' }
const GRID = '#e7e7e7'
const AXIS = '#c2c2c2'
const INK_2 = '#666666'
const CHAR_W = 6.6 // approx. width of a 12px system-ui glyph

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

function niceStep(x: number): number {
  const exp = Math.floor(Math.log10(x))
  const f = x / 10 ** exp
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10
  return nf * 10 ** exp
}

/** 0 … a clean maximum ≥ max, in about `count` steps. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1]
  const step = niceStep(max / count)
  const top = Math.ceil(max / step - 1e-9) * step
  const ticks: number[] = []
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(+v.toFixed(10))
  return ticks
}

/** Axis number: full under 10,000, compact above (12K, 1.5M). */
export function compactNumber(v: number): string {
  const a = Math.abs(v)
  if (a >= 1_000_000) return `${+(v / 1_000_000).toFixed(1)}M`
  if (a >= 10_000) return `${+(v / 1000).toFixed(1)}K`
  return v.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

function truncate(text: string, maxChars: number): string {
  if (maxChars < 2) return ''
  return text.length > maxChars ? `${text.slice(0, Math.max(1, maxChars - 1))}…` : text
}

/** Bar with a 4px rounded data-end and a square baseline. */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w, h / 2)
  if (w <= 0) return ''
  return `M${x},${y}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - r)}z`
}

function Tooltip({ left, top, width, children }: { left: number; top: number; width: number; children: React.ReactNode }) {
  const clamped = Math.min(Math.max(left, 80), Math.max(80, width - 80))
  return (
    <div
      className="pointer-events-none absolute z-10 min-w-[7rem] -translate-x-1/2 -translate-y-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-lg"
      style={{ left: clamped, top: Math.max(0, top - 8) }}
    >
      {children}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Line / area chart (single series) with a crosshair that snaps to the nearest X
// ─────────────────────────────────────────────────────────────────────────────

export function LineChart({
  points,
  color = SERIES[0],
  seriesName,
  formatValue,
  formatAxis = compactNumber,
  height = 240,
  ariaLabel,
}: {
  points: { label: string; value: number }[]
  color?: string
  seriesName: string
  formatValue: (v: number) => string
  formatAxis?: (v: number) => string
  height?: number
  ariaLabel: string
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)
  const n = points.length
  const ticks = niceTicks(Math.max(0, ...points.map((p) => p.value)))
  const top = ticks[ticks.length - 1] || 1
  const tickLabels = ticks.map(formatAxis)
  const m = { top: 12, right: 16, bottom: 28, left: Math.max(32, Math.max(...tickLabels.map((l) => l.length)) * CHAR_W + 12) }
  const iw = Math.max(10, width - m.left - m.right)
  const ih = height - m.top - m.bottom
  const x = (i: number) => m.left + (n <= 1 ? iw / 2 : (i * iw) / (n - 1))
  const y = (v: number) => m.top + ih - (v / top) * ih

  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join('')
  const area = n ? `${line}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z` : ''
  const maxLabels = Math.max(2, Math.floor(iw / 84))
  const stride = Math.max(1, Math.ceil(n / maxLabels))
  const showDots = n <= 45

  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - rect.left
    const idx = n <= 1 ? 0 : Math.round(((px - m.left) / iw) * (n - 1))
    setActive(Math.min(n - 1, Math.max(0, idx)))
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowRight') setActive((a) => Math.min(n - 1, (a ?? -1) + 1))
    else if (e.key === 'ArrowLeft') setActive((a) => Math.max(0, (a ?? n) - 1))
    else return
    e.preventDefault()
  }

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={ariaLabel}
          tabIndex={0}
          className="touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          onPointerMove={onPointerMove}
          onPointerDown={onPointerMove}
          onPointerLeave={() => setActive(null)}
          onFocus={() => setActive(n - 1)}
          onBlur={() => setActive(null)}
          onKeyDown={onKeyDown}
        >
          {ticks.map((t, i) => (
            <g key={t}>
              <line x1={m.left} x2={width - m.right} y1={y(t)} y2={y(t)} stroke={i === 0 ? AXIS : GRID} strokeWidth={1} />
              <text x={m.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill={INK_2} className="tabular-nums">
                {tickLabels[i]}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            i % stride === 0 || (i === n - 1 && (n - 1) % stride > stride / 2) ? (
              <text
                key={p.label + i}
                x={x(i)}
                y={height - 8}
                fontSize={11}
                fill={INK_2}
                textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'}
              >
                {p.label}
              </text>
            ) : null,
          )}
          <path d={area} fill={color} fillOpacity={0.1} />
          <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {showDots &&
            points.map((p, i) => (
              <circle key={i} cx={x(i)} cy={y(p.value)} r={3} fill={color} stroke="#fff" strokeWidth={1.5} />
            ))}
          {active !== null && points[active] && (
            <g pointerEvents="none">
              <line x1={x(active)} x2={x(active)} y1={m.top} y2={m.top + ih} stroke={AXIS} strokeWidth={1} />
              <circle cx={x(active)} cy={y(points[active].value)} r={5} fill={color} stroke="#fff" strokeWidth={2} />
            </g>
          )}
        </svg>
      )}
      {active !== null && points[active] && (
        <Tooltip left={x(active)} top={y(points[active].value)} width={width}>
          <p className="text-gray-500">{points[active].label}</p>
          <p className="mt-0.5 flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3 rounded" style={{ background: color }} />
            <span className="font-semibold text-gray-900">{formatValue(points[active].value)}</span>
            <span className="text-gray-500">{seriesName}</span>
          </p>
        </Tooltip>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Horizontal bars: label above each bar (fits long item names on phones),
// value at the tip for single-series charts, tooltip per row.
// ─────────────────────────────────────────────────────────────────────────────

export interface BarSeries {
  name: string
  color: string
}

export interface BarRow {
  label: string
  values: number[]
  /** Per-row colour override (single series only). */
  color?: string
  /** Extra line in the tooltip. */
  note?: string
}

export function HBarChart({
  rows,
  series,
  formatValue,
  formatAxis = compactNumber,
  ariaLabel,
}: {
  rows: BarRow[]
  series: BarSeries[]
  formatValue: (v: number) => string
  formatAxis?: (v: number) => string
  ariaLabel: string
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)
  const grouped = series.length > 1
  const barH = grouped ? 10 : 14
  const barGap = 2
  const labelH = 16
  const rowGap = 10
  const barsH = series.length * barH + (series.length - 1) * barGap
  const rowH = labelH + barsH + rowGap
  const legendH = grouped ? 24 : 0
  const axisH = 22

  const max = Math.max(0, ...rows.flatMap((r) => r.values))
  const ticks = niceTicks(max)
  const top = ticks[ticks.length - 1] || 1
  const valueLabels = rows.map((r) => formatValue(r.values[0] ?? 0))
  const m = {
    top: legendH + 4,
    right: grouped ? 12 : Math.max(...valueLabels.map((l) => l.length), 3) * CHAR_W + 14,
    left: 4,
  }
  const iw = Math.max(10, width - m.left - m.right)
  const height = m.top + rows.length * rowH + axisH
  const xs = (v: number) => (Math.max(0, v) / top) * iw
  const labelChars = Math.floor((width - 8) / CHAR_W)
  const rowY = (i: number) => m.top + i * rowH

  return (
    <div ref={ref} className="relative w-full" style={{ minHeight: height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} onPointerLeave={() => setActive(null)}>
          {grouped && (
            <g>
              {series.map((s, i) => (
                <g key={s.name} transform={`translate(${m.left + i * 110},4)`}>
                  <rect width={12} height={12} rx={3} fill={s.color} />
                  <text x={18} y={10} fontSize={12} fill={INK_2}>
                    {s.name}
                  </text>
                </g>
              ))}
            </g>
          )}
          {ticks.map((t, i) => (
            <g key={t}>
              <line
                x1={m.left + xs(t)}
                x2={m.left + xs(t)}
                y1={m.top}
                y2={height - axisH}
                stroke={i === 0 ? AXIS : GRID}
                strokeWidth={1}
              />
              <text
                x={m.left + xs(t)}
                y={height - 6}
                fontSize={11}
                fill={INK_2}
                textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}
                className="tabular-nums"
              >
                {formatAxis(t)}
              </text>
            </g>
          ))}
          {rows.map((r, i) => {
            const y0 = rowY(i)
            const isActive = active === i
            return (
              <g
                key={r.label + i}
                onPointerEnter={() => setActive(i)}
                onPointerDown={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                tabIndex={0}
                className="outline-none"
                aria-label={`${r.label}: ${series.map((s, k) => `${grouped ? s.name + ' ' : ''}${formatValue(r.values[k] ?? 0)}`).join(', ')}`}
              >
                <rect x={0} y={y0 - 2} width={width} height={rowH} fill={isActive ? '#f5f7fa' : 'transparent'} rx={4} />
                <text x={m.left} y={y0 + 11} fontSize={12} fill="#374151">
                  {truncate(r.label, labelChars)}
                </text>
                {series.map((s, k) => {
                  const v = r.values[k] ?? 0
                  const by = y0 + labelH + k * (barH + barGap)
                  const w = xs(v)
                  return (
                    <g key={s.name}>
                      <path d={barPath(m.left, by, w, barH)} fill={(!grouped && r.color) || s.color} />
                      {!grouped && (
                        <text x={m.left + w + 6} y={by + barH / 2} dy="0.32em" fontSize={12} fill="#111827" className="tabular-nums">
                          {valueLabels[i]}
                        </text>
                      )}
                    </g>
                  )
                })}
              </g>
            )
          })}
        </svg>
      )}
      {active !== null && rows[active] && (
        <Tooltip left={m.left + Math.min(iw, xs(Math.max(...rows[active].values))) / 2 + 40} top={rowY(active)} width={width}>
          <p className="max-w-[16rem] break-words text-gray-500">{rows[active].label}</p>
          {series.map((s, k) => (
            <p key={s.name} className="mt-0.5 flex items-center gap-1.5">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm"
                style={{ background: (!grouped && rows[active].color) || s.color }}
              />
              <span className="font-semibold text-gray-900">{formatValue(rows[active].values[k] ?? 0)}</span>
              <span className="text-gray-500">{s.name}</span>
            </p>
          ))}
          {rows[active].note && <p className="mt-0.5 text-gray-500">{rows[active].note}</p>}
        </Tooltip>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Donut with legend; beyond `maxSlices` the tail folds into "Other".
// ─────────────────────────────────────────────────────────────────────────────

function arcPath(cx: number, cy: number, R: number, r: number, a0: number, a1: number): string {
  if (a1 - a0 >= Math.PI * 2 - 1e-6) {
    return `M${cx - R},${cy}a${R},${R} 0 1 0 ${2 * R},0a${R},${R} 0 1 0 ${-2 * R},0Z` +
      `M${cx - r},${cy}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0Z`
  }
  const p = (rad: number, a: number) => [cx + rad * Math.sin(a), cy - rad * Math.cos(a)]
  const large = a1 - a0 > Math.PI ? 1 : 0
  const [x0, y0] = p(R, a0)
  const [x1, y1] = p(R, a1)
  const [x2, y2] = p(r, a1)
  const [x3, y3] = p(r, a0)
  return `M${x0},${y0}A${R},${R} 0 ${large} 1 ${x1},${y1}L${x2},${y2}A${r},${r} 0 ${large} 0 ${x3},${y3}Z`
}

export function DonutChart({
  slices,
  formatValue,
  describe,
  maxSlices = 7,
  ariaLabel,
}: {
  slices: { label: string; value: number }[]
  formatValue: (v: number) => string
  /** Optional extra tooltip text per original slice label. */
  describe?: (label: string) => string | null
  maxSlices?: number
  ariaLabel: string
}) {
  const [active, setActive] = useState<number | null>(null)
  const positive = slices.filter((s) => s.value > 0)
  const folded =
    positive.length > maxSlices + 1
      ? [
          ...positive.slice(0, maxSlices),
          { label: `Other (${positive.length - maxSlices})`, value: positive.slice(maxSlices).reduce((s, x) => s + x.value, 0) },
        ]
      : positive
  const total = folded.reduce((s, x) => s + x.value, 0)
  const colorOf = (i: number) => (folded.length > maxSlices && i === folded.length - 1 ? OTHER_COLOR : SERIES[i % SERIES.length])

  const size = 180
  const R = 86
  const r = 56
  const arcs = folded.reduce<{ label: string; value: number; i: number; a0: number; a1: number }[]>((acc, s, i) => {
    const a0 = acc.length ? acc[acc.length - 1].a1 : 0
    acc.push({ ...s, i, a0, a1: a0 + (total > 0 ? (s.value / total) * Math.PI * 2 : 0) })
    return acc
  }, [])
  const current = active !== null ? folded[active] : null

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={ariaLabel} className="shrink-0" onPointerLeave={() => setActive(null)}>
        {arcs.map((a) => (
          <path
            key={a.label}
            d={arcPath(size / 2, size / 2, active === a.i ? R + 3 : R, r, a.a0, a.a1)}
            fill={colorOf(a.i)}
            fillRule="evenodd"
            stroke="#fff"
            strokeWidth={2}
            opacity={active === null || active === a.i ? 1 : 0.45}
            onPointerEnter={() => setActive(a.i)}
            onPointerDown={() => setActive(a.i)}
          />
        ))}
        <text x={size / 2} y={size / 2 - 8} textAnchor="middle" fontSize={11} fill={INK_2}>
          {current ? truncate(current.label, 16) : 'Total'}
        </text>
        <text x={size / 2} y={size / 2 + 12} textAnchor="middle" fontSize={15} fontWeight={600} fill="#111827">
          {formatValue(current ? current.value : total)}
        </text>
        {current && total > 0 && (
          <text x={size / 2} y={size / 2 + 28} textAnchor="middle" fontSize={11} fill={INK_2}>
            {((current.value / total) * 100).toFixed(1)}%
          </text>
        )}
      </svg>
      <ul className="w-full min-w-0 flex-1 space-y-1 text-sm">
        {folded.map((s, i) => {
          const extra = describe?.(s.label)
          return (
            <li
              key={s.label}
              tabIndex={0}
              onPointerEnter={() => setActive(i)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              className={cn(
                'flex items-center gap-2 rounded-md px-2 py-1 outline-none',
                active === i ? 'bg-gray-100' : 'hover:bg-gray-50',
              )}
              title={extra ?? undefined}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colorOf(i) }} />
              <span className="min-w-0 flex-1 truncate text-gray-700">{s.label}</span>
              <span className="shrink-0 tabular-nums font-medium text-gray-900">{formatValue(s.value)}</span>
              <span className="w-12 shrink-0 text-right tabular-nums text-xs text-gray-500">
                {total > 0 ? `${((s.value / total) * 100).toFixed(0)}%` : '—'}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Meter (budget vs actual)
// ─────────────────────────────────────────────────────────────────────────────

export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? (value / max) * 100 : 0
  const color = pct > 100 ? STATUS.critical : pct >= 85 ? STATUS.warning : SERIES[0]
  const track = pct > 100 ? '#fde2e2' : pct >= 85 ? '#fdf0cf' : '#cce3fd'
  return (
    <div>
      <div
        className="h-3 w-full overflow-hidden rounded-full"
        style={{ background: track }}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Math.round(max)}
        aria-valuenow={Math.round(value)}
      >
        <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, pct)}%`, background: color }} />
      </div>
    </div>
  )
}
