'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Check, ChevronsUpDown, Settings, Boxes } from 'lucide-react'
import { cn } from '@/lib/utils'
import { isPathHidden } from '@/lib/permissions'

export type AppId = 'assets' | 'inventory'

export const APPS: {
  id: AppId
  name: string
  tagline: string
  href: string
  icon: React.ElementType
  color: string
}[] = [
  { id: 'assets', name: 'Asset Manager', tagline: 'Service & Maintenance', href: '/', icon: Settings, color: 'bg-blue-600' },
  { id: 'inventory', name: 'Inventory Manager', tagline: 'Lab Supplies & Orders', href: '/inventory', icon: Boxes, color: 'bg-emerald-600' },
]

export function currentApp(pathname: string): AppId {
  return pathname === '/inventory' || pathname.startsWith('/inventory/') ? 'inventory' : 'assets'
}

interface AppSwitcherProps {
  pathname: string
  hiddenPages: string[]
  onNavigate?: () => void
}

/** Dropdown at the top of the sidebar for switching between the two apps. */
export default function AppSwitcher({ pathname, hiddenPages, onNavigate }: AppSwitcherProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const active = APPS.find((a) => a.id === currentApp(pathname))!
  const apps = APPS.filter((a) => a.id === 'assets' || !isPathHidden(a.href, hiddenPages))

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const ActiveIcon = active.icon

  return (
    <div ref={ref} className="relative flex-1 min-w-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={apps.length < 2}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-slate-800 disabled:hover:bg-transparent"
      >
        <div className={cn('flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg', active.color)}>
          <ActiveIcon className="h-5 w-5 text-white" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">{active.name}</p>
          <p className="truncate text-xs text-slate-400">{active.tagline}</p>
        </div>
        {apps.length > 1 && <ChevronsUpDown className="h-4 w-4 flex-shrink-0 text-slate-400" />}
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden rounded-lg border border-slate-700 bg-slate-800 py-1 shadow-xl"
        >
          <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Switch app</p>
          {apps.map((app) => {
            const Icon = app.icon
            const selected = app.id === active.id
            return (
              <Link
                key={app.id}
                href={app.href}
                role="option"
                aria-selected={selected}
                onClick={() => {
                  setOpen(false)
                  onNavigate?.()
                }}
                className={cn(
                  'flex items-center gap-3 px-3 py-2 text-sm transition-colors',
                  selected ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-700 hover:text-white',
                )}
              >
                <div className={cn('flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md', app.color)}>
                  <Icon className="h-4 w-4 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{app.name}</p>
                  <p className="truncate text-xs text-slate-400">{app.tagline}</p>
                </div>
                {selected && <Check className="h-4 w-4 flex-shrink-0 text-emerald-400" />}
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
