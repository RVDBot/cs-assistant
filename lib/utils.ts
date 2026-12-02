import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Dates from SQLite: CURRENT_TIMESTAMP writes 'YYYY-MM-DD HH:MM:SS' in UTC without a zone,
// which browsers would read as local time (an hour off in the Netherlands).
const SQLITE_UTC = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/

/** WooCommerce's 'YYYY-MM-DDTHH:MM:SS' (shop time, no zone) is deliberately left alone. */
export function parseDbDate(value: string): Date {
  return new Date(SQLITE_UTC.test(value) ? `${value.replace(' ', 'T')}Z` : value)
}

export function formatTime(dateStr: string): string {
  const date = parseDbDate(dateStr)
  return date.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })
}

export function formatDate(dateStr: string): string {
  const date = parseDbDate(dateStr)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate())

  const diff = today.getTime() - d.getTime()
  const days = diff / (1000 * 60 * 60 * 24)

  if (days === 0) return date.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })
  if (days === 1) return 'Gisteren'
  if (days < 7) return date.toLocaleDateString('nl-NL', { weekday: 'long' })
  return date.toLocaleDateString('nl-NL', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export const LANGUAGE_NAMES: Record<string, string> = {
  en: '🇬🇧 Engels',
  nl: '🇳🇱 Nederlands',
  fr: '🇫🇷 Frans',
  de: '🇩🇪 Duits',
  es: '🇪🇸 Spaans',
  it: '🇮🇹 Italiaans',
  pt: '🇵🇹 Portugees',
  ar: '🇸🇦 Arabisch',
  tr: '🇹🇷 Turks',
  pl: '🇵🇱 Pools',
  ru: '🇷🇺 Russisch',
  zh: '🇨🇳 Chinees',
  ja: '🇯🇵 Japans',
  ko: '🇰🇷 Koreaans',
}

export function getLanguageName(code: string): string {
  return LANGUAGE_NAMES[code] || code.toUpperCase()
}

export function formatPhone(phone: string): string {
  return phone.replace(/^whatsapp:/i, '')
}

export function formatContactName(name: string | null, phone: string, email?: string | null): string {
  const clean = phone ? formatPhone(phone) : (email || '')
  const n = name?.trim()
  // A "name" that is only the email address (or phone) adds nothing: don't show it twice
  if (!n || n.toLowerCase() === clean.toLowerCase() || n.toLowerCase() === (email || '').toLowerCase()) return clean
  return `${n} (${clean})`
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
