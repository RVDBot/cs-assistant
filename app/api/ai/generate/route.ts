import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/db'
import { generateAnswer, type ImageAttachment, type PdfDocument } from '@/lib/claude'
import { readMediaFile } from '@/lib/media'
import { parseDbTime, pdfsToRead } from '@/lib/conversation-context'
import { validStoredMedia } from '@/lib/file-types'
import { log } from '@/lib/logger'
import { recordDraft } from '@/lib/learning'
import { activeOrderErrorForConversation } from '@/lib/order-errors'
import { orderErrorPromptContext, orderMessageMode } from '@/lib/order-error'
import { shippingOf } from '@/lib/order-error-view'
import { currentReturnForConversation, returnLines } from '@/lib/returns-store'
import { returnPromptContext } from '@/lib/returns'
import { gatherCustomerOrders } from '@/lib/conversation-orders'
import { fetchLinkedPages } from '@/lib/linked-pages'

const SUPPORTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
// A pdf the AI reads itself; a bigger one only goes along by name
const MAX_PDF_BYTES = 10 * 1024 * 1024

export async function POST(req: NextRequest) {
  const { conversation_id, pre_context, attachments, attached_media } = await req.json()

  if (!conversation_id) {
    return NextResponse.json({ error: 'Missing conversation_id' }, { status: 400 })
  }

  const db = getDb()
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversation_id) as {
    id: number; customer_phone: string | null; customer_email: string | null; customer_name: string | null; detected_language: string
  } | undefined

  if (!conv) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const messages = db.prepare(`
    SELECT direction, content, content_dutch, content_customer_lang, media_url, sent_at, channel FROM messages
    WHERE conversation_id = ?
    ORDER BY sent_at ASC
  `).all(conversation_id) as {
    direction: 'inbound' | 'outbound'; content: string; content_dutch: string | null; content_customer_lang: string | null
    media_url: string | null; sent_at: string; channel: string
  }[]

  const lastInbound = [...messages].reverse().find(m => m.direction === 'inbound')
  // An open order error: the AI knows the problem and may write first, before the customer does
  const orderError = activeOrderErrorForConversation(conv.id)
  // A return from the fulfilment centre (open, or refunded this week): the AI knows it too
  const ret = currentReturnForConversation(conv.id)
  if (!lastInbound && !orderError && !ret) {
    return NextResponse.json({ error: 'No customer message found' }, { status: 400 })
  }
  const returnContext = ret ? returnPromptContext({
    orderNumber: ret.order_number || ret.external_order,
    items: returnLines(ret.id).map(l => ({
      name: ret.order_data?.line_items?.find(i => i.sku === l.sku)?.name || l.sku,
      quantity: l.quantity,
    })),
    reason: ret.reason,
    damaged: !!ret.damaged,
    status: ret.status,
    refundAmount: ret.refund_amount,
  }) : undefined
  const errorContext = orderError ? orderErrorPromptContext({
    kind: orderError.kind,
    message: orderError.message,
    orderNumber: orderError.order_number,
    status: orderError.status,
    current: shippingOf(orderError),
    suggestion: orderError.suggestion,
    fixedAddress: orderError.fixed_address,
  }) : undefined
  const orderContext = [errorContext, returnContext].filter(Boolean).join('\n\n') || undefined
  // Since when there is something to tell: the order error's first mail, or when Bee processed the
  // return (a customer who wrote after that gets a reply, not a first message); the newer of the two
  const problemSince = [orderError?.first_seen, ret?.returned_at]
    .filter((s): s is string => !!s)
    .sort((a, b) => parseDbTime(a).getTime() - parseDbTime(b).getTime())
    .pop()

  // Load any images attached to the last inbound message so Claude can see them
  const images: ImageAttachment[] = []
  if (lastInbound?.media_url) {
    try {
      const items = JSON.parse(lastInbound.media_url) as Array<{ id: string; contentType: string }>
      for (const item of items) {
        if (!SUPPORTED_IMAGE_TYPES.includes(item.contentType)) continue
        const buf = readMediaFile(item.id)
        if (buf) images.push({ data: buf.toString('base64'), mediaType: item.contentType as ImageAttachment['mediaType'] })
      }
    } catch {}
  }

  // De laatste 30 berichten met tijdstempel. Van onze berichten telt wat de klant
  // daadwerkelijk zag (de vertaalde versie).
  const transcript = messages.slice(-30).map(m => ({
    direction: m.direction,
    content: m.direction === 'outbound' ? (m.content_customer_lang || m.content) : m.content,
    contentDutch: m.content_dutch,
    sentAt: parseDbTime(m.sent_at),
  }))

  // Without a customer message (the AI writes first about an order problem) it is an email
  const channel = !lastInbound || lastInbound.channel === 'email' ? 'email' : 'whatsapp'
  // Files the team attached in the reply box (the invoice, a return label): the answer says they
  // are attached, and the AI reads the pdfs itself so it knows what they say
  const media = validStoredMedia(attached_media) || []
  const attached: string[] = media.length
    ? media.map(m => m.name || m.id)
    : Array.isArray(attachments) ? attachments.filter((n: unknown): n is string => typeof n === 'string') : []
  const documents: PdfDocument[] = pdfsToRead(media).flatMap(m => {
    const file = readMediaFile(m.id)
    return file && file.length <= MAX_PDF_BYTES ? [{ name: m.name || m.id, data: file.toString('base64') }] : []
  })
  try {
    // The customer's orders, where each recent parcel is now, and the e-mail address in the order.
    // Only a mail conversation has an address the customer writes from (on WhatsApp the address
    // on the conversation was copied from the order, so comparing it would say nothing).
    // Links in the team member's instructions (a tracking link): read like the improve box does
    const [customerOrders, fetchedPages] = await Promise.all([
      gatherCustomerOrders(conv.id, channel === 'email' ? conv.customer_email : null),
      typeof pre_context === 'string' ? fetchLinkedPages(pre_context).catch(() => []) : Promise.resolve([]),
    ])
    const result = await generateAnswer({
      transcript,
      customerLanguage: conv.detected_language,
      customerName: conv.customer_name,
      channel,
      conversationId: conv.id,
      preContext: pre_context || '',
      images,
      orderContext,
      // Since the order error appeared: nothing said yet → first message; only we wrote → a reminder
      orderMode: problemSince ? orderMessageMode({
        inbound: messages.filter(m => m.direction === 'inbound').map(m => m.sent_at),
        outbound: messages.filter(m => m.direction === 'outbound').map(m => m.sent_at),
        firstSeen: problemSince,
      }) : undefined,
      attachments: attached,
      documents,
      customerOrders,
      fetchedPages,
    })
    // The score goes with the draft. Context or files from the team: an automatic reply
    // would not have them, so the confidence overview leaves those drafts out.
    recordDraft(conv.id, result.dutch, result.confidence === null ? undefined : {
      confidence: result.confidence,
      reason: result.reason,
      channel,
      withContext: !!(typeof pre_context === 'string' && pre_context.trim()) || attached.length > 0,
    })
    return NextResponse.json(result)
  } catch (e) {
    log('error', 'ai', 'Antwoord genereren mislukt', { error: e instanceof Error ? e.message : String(e) }, conv.id)
    return NextResponse.json({ error: 'Er ging iets mis bij het genereren van een antwoord.' }, { status: 500 })
  }
}
