// Photos sent together (a WhatsApp album) arrive as separate messages: Meta passes the album
// itself on only as an "unsupported" notice. The chat shows them as one album again.
// Without imports, so tests/ can load this file directly with `node --test`.

export interface AlbumMessage {
  id: number
  direction: string
  channel?: string | null
  sent_at: string
  content: string
  content_customer_lang?: string | null
  media_url?: string | null
  reply_to?: string | null
}

export interface MediaItem {
  id?: string
  url?: string
  contentType: string
  name?: string
}

export type AlbumRole = { role: 'lead'; memberIds: number[] } | { role: 'member' } | { role: 'hidden' }

/** Seconds between two photos of one album at most (each photo is downloaded on its own). */
export const ALBUM_GAP_SECONDS = 120
// What the app stored for Meta's album notice before it was left out
const OLD_ALBUM_NOTICE = '⚠️ Niet-ondersteund bericht'
const OLD_NOTICE_GAP_SECONDS = 30

/** The items of a message whose media are all images, else null. */
export function imageItems(mediaUrl: string | null | undefined): MediaItem[] | null {
  if (!mediaUrl) return null
  try {
    const items = JSON.parse(mediaUrl) as MediaItem[]
    if (!Array.isArray(items) || !items.length) return null
    return items.every(m => typeof m?.contentType === 'string' && m.contentType.startsWith('image/')) ? items : null
  } catch { return null }
}

/** True for no text or only the label the app writes for a photo without caption. */
export function isPhotoLabel(text: string | null | undefined): boolean {
  return /^\s*(?:📷 Afbeelding(?:,\s*|\s*$))*$/u.test(text || '')
}

// What the app writes as text for a file sent without any (see messages and inbound WhatsApp)
const MEDIA_LABELS = new Set(['📎 Bijlage', '📷 Afbeelding', '🎥 Video', '🎵 Audio'])

/**
 * True when the text of a message with files is only the placeholder written for files sent
 * without text ("📎 Factuur.pdf", "📎 Bijlage, 🎥 Video"): the bubble shows the files instead.
 */
export function isFileLabel(text: string | null | undefined, mediaUrl: string | null | undefined): boolean {
  let items: MediaItem[]
  try { items = JSON.parse(mediaUrl || 'null') } catch { return false }
  if (!Array.isArray(items) || !items.length) return false
  const t = (text || '').trim()
  if (!t) return true
  const labels = new Set([...MEDIA_LABELS, ...items.filter(m => m?.name).map(m => `📎 ${m.name}`)])
  // A file name may itself hold ", ": the whole text first
  return labels.has(t) || t.split(', ').every(part => labels.has(part))
}

function seconds(sentAt: string): number {
  return new Date(sentAt.includes('T') ? sentAt : sentAt.replace(' ', 'T') + 'Z').getTime() / 1000
}

function isPhoto(m: AlbumMessage): boolean {
  return m.channel !== 'email' && !!imageItems(m.media_url)
    && isPhotoLabel(m.content) && isPhotoLabel(m.content_customer_lang ?? m.content)
}

/**
 * The album each message belongs to, by message id: the first photo leads (and shows them
 * all), the others are members (not shown on their own). Photos only join when they come
 * from the same side within ALBUM_GAP_SECONDS of each other, without caption or reply.
 * The old album notice right before an album is hidden.
 */
export function albumRoles(messages: AlbumMessage[]): Map<number, AlbumRole> {
  const roles = new Map<number, AlbumRole>()
  let i = 0
  while (i < messages.length) {
    if (!isPhoto(messages[i])) { i++; continue }
    let j = i + 1
    while (
      j < messages.length && isPhoto(messages[j]) && !messages[j].reply_to
      && messages[j].direction === messages[i].direction
      && seconds(messages[j].sent_at) - seconds(messages[j - 1].sent_at) <= ALBUM_GAP_SECONDS
    ) j++
    if (j - i >= 2) {
      const members = messages.slice(i, j)
      roles.set(members[0].id, { role: 'lead', memberIds: members.map(m => m.id) })
      for (const m of members.slice(1)) roles.set(m.id, { role: 'member' })
      const prev = messages[i - 1]
      if (prev && prev.direction === members[0].direction && !prev.media_url && prev.content.trim() === OLD_ALBUM_NOTICE
        && seconds(members[0].sent_at) - seconds(prev.sent_at) <= OLD_NOTICE_GAP_SECONDS) {
        roles.set(prev.id, { role: 'hidden' })
      }
    }
    i = j
  }
  return roles
}
