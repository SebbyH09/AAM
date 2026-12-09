'use client'

/**
 * Order cart and consume cart, kept in localStorage so they persist across
 * pages (port of public/JS/cartManager.js). Use the hooks in components; the
 * plain functions work anywhere on the client.
 */

import { useSyncExternalStore } from 'react'

const ORDER_CART_KEY = 'vfp_orderCart'
const CONSUME_CART_KEY = 'vfp_consumeCart'
const EVENT = 'inv-cart-change'

export interface CartVariant {
  label: string
  brand: string
  vendor: string
  catalog: string
  isPrimary: boolean
}

export interface OrderCartEntry {
  itemId: string
  name: string
  brand: string
  vendor: string
  catalog: string
  quantity: number
  cost: number
  currentQty: number
  minQty: number
  maxQty: number
  alternates: { brand: string; vendor: string; catalog_number: string }[]
  /** Missing means the primary product. */
  selectedVariant?: CartVariant
}

export interface ConsumeCartEntry {
  itemId: string
  name: string
  brand: string
  catalog: string
  consumeQuantity: number
  currentQty: number
}

type Cart<T> = Record<string, T>

const EMPTY = '{}'
function read(key: string): string {
  if (typeof window === 'undefined') return EMPTY
  try {
    return localStorage.getItem(key) || EMPTY
  } catch {
    return EMPTY
  }
}
function parse<T>(raw: string): Cart<T> {
  try {
    return JSON.parse(raw) as Cart<T>
  } catch {
    return {}
  }
}
function write<T>(key: string, cart: Cart<T>) {
  try {
    if (Object.keys(cart).length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(cart))
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(EVENT))
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(EVENT, cb)
    window.removeEventListener('storage', cb)
  }
}

// Snapshots must be referentially stable between calls, so cache by raw string.
const cache = new Map<string, { raw: string; value: Cart<unknown> }>()
function snapshot<T>(key: string): Cart<T> {
  const raw = read(key)
  const hit = cache.get(key)
  if (hit && hit.raw === raw) return hit.value as Cart<T>
  const value = parse<T>(raw)
  cache.set(key, { raw, value })
  return value
}
const serverEmpty = {}

// ── Order cart ──
export function getOrderCart(): Cart<OrderCartEntry> {
  return parse<OrderCartEntry>(read(ORDER_CART_KEY))
}
export function addToOrderCart(item: Partial<OrderCartEntry> & { itemId: string; name: string }) {
  const cart = getOrderCart()
  if (!cart[item.itemId]) {
    cart[item.itemId] = {
      itemId: item.itemId,
      name: item.name,
      brand: item.brand || '',
      vendor: item.vendor || '',
      catalog: item.catalog || '',
      quantity: item.quantity || 1,
      cost: item.cost || 0,
      currentQty: item.currentQty || 0,
      minQty: item.minQty || 0,
      maxQty: item.maxQty || 0,
      alternates: item.alternates || [],
      selectedVariant: item.selectedVariant,
    }
  }
  write(ORDER_CART_KEY, cart)
}
export function updateOrderCartItem(itemId: string, changes: Partial<OrderCartEntry>) {
  const cart = getOrderCart()
  if (!cart[itemId]) return
  cart[itemId] = { ...cart[itemId], ...changes }
  write(ORDER_CART_KEY, cart)
}
export function removeFromOrderCart(itemId: string) {
  const cart = getOrderCart()
  delete cart[itemId]
  write(ORDER_CART_KEY, cart)
}
export function clearOrderCart() {
  write(ORDER_CART_KEY, {})
}
export function useOrderCart(): Cart<OrderCartEntry> {
  return useSyncExternalStore(subscribe, () => snapshot<OrderCartEntry>(ORDER_CART_KEY), () => serverEmpty)
}

// ── Consume cart ──
export function getConsumeCart(): Cart<ConsumeCartEntry> {
  return parse<ConsumeCartEntry>(read(CONSUME_CART_KEY))
}
export function addToConsumeCart(item: Partial<ConsumeCartEntry> & { itemId: string; name: string }) {
  const cart = getConsumeCart()
  if (!cart[item.itemId]) {
    cart[item.itemId] = {
      itemId: item.itemId,
      name: item.name,
      brand: item.brand || '',
      catalog: item.catalog || '',
      consumeQuantity: item.consumeQuantity || 1,
      currentQty: item.currentQty || 0,
    }
  }
  write(CONSUME_CART_KEY, cart)
}
export function removeFromConsumeCart(itemId: string) {
  const cart = getConsumeCart()
  delete cart[itemId]
  write(CONSUME_CART_KEY, cart)
}
export function clearConsumeCart() {
  write(CONSUME_CART_KEY, {})
}
export function useConsumeCart(): Cart<ConsumeCartEntry> {
  return useSyncExternalStore(subscribe, () => snapshot<ConsumeCartEntry>(CONSUME_CART_KEY), () => serverEmpty)
}

// ── Remembered "your name" for shared logins (port of namePicker.js) ──
const NAME_KEY = 'vfp_personName'
export function getRememberedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) || ''
  } catch {
    return ''
  }
}
export function rememberName(name: string) {
  try {
    if (name) localStorage.setItem(NAME_KEY, name)
  } catch {
    /* storage off */
  }
}
