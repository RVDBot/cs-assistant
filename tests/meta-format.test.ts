import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  verifyMetaSignature, customerKey, parseMetaWebhook, isNoiseMessage,
  textPayload, mediaPayload, templatePayload, reactionPayload, readPayload, typingPayload,
  templateSlug, checkPlaceholders, checkTemplateBody, TEMPLATE_LANGUAGES,
} from '../lib/meta-format.ts'

const sign = (body: string, secret: string) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')

test('a webhook signed with the app secret is accepted; anything else is refused', async () => {
  const body = '{"object":"whatsapp_business_account"}'
  assert.equal(await verifyMetaSignature(body, sign(body, 'geheim'), 'geheim'), true)
  assert.equal(await verifyMetaSignature(body, sign(body, 'ander'), 'geheim'), false)
  assert.equal(await verifyMetaSignature(body + ' ', sign(body, 'geheim'), 'geheim'), false)
  assert.equal(await verifyMetaSignature(body, null, 'geheim'), false)
  assert.equal(await verifyMetaSignature(body, sign(body, ''), ''), false)
})

test('the customer key matches the Twilio conversations, or falls back to the BSUID', () => {
  assert.equal(customerKey('31612345678', 'NL.123'), 'whatsapp:+31612345678')
  assert.equal(customerKey(undefined, 'NL.123'), 'whatsapp:NL.123')
  assert.equal(customerKey(undefined, undefined), null)
})

const wrap = (value: unknown, field = 'messages') => ({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field, value }] }] })
const contact = { profile: { name: 'Sanne' }, wa_id: '31612345678', user_id: 'NL.987' }

test('a batch with a text, a reply, media, a reaction, its removal and statuses is fully parsed', () => {
  const events = parseMetaWebhook(wrap({
    contacts: [contact],
    messages: [
      { from: '31612345678', id: 'wamid.A', timestamp: '1764700000', type: 'text', text: { body: 'Hoi' } },
      { from: '31612345678', id: 'wamid.B', timestamp: '1764700001', type: 'text', text: { body: 'Ja' }, context: { from: '316', id: 'wamid.OUT1' } },
      { from: '31612345678', id: 'wamid.C', timestamp: '1764700002', type: 'document', document: { id: 'MEDIA1', mime_type: 'application/pdf', filename: 'bon.pdf', caption: 'Mijn bon' } },
      { from: '31612345678', id: 'wamid.D', timestamp: '1764700003', type: 'reaction', reaction: { message_id: 'wamid.OUT1', emoji: '👍' } },
      { from: '31612345678', id: 'wamid.E', timestamp: '1764700004', type: 'reaction', reaction: { message_id: 'wamid.OUT1' } },
    ],
    statuses: [
      { id: 'wamid.OUT1', status: 'read', timestamp: '1764700005', recipient_id: '31612345678' },
      { id: 'wamid.OUT2', status: 'failed', timestamp: '1764700006', recipient_id: '31612345678', errors: [{ code: 131047, title: 'Re-engagement message' }] },
    ],
  }))
  assert.equal(events.length, 7)
  const [a, b, c, d, e, s1, s2] = events as any[]
  assert.deepEqual(a, { kind: 'message', message: { id: 'wamid.A', from: 'whatsapp:+31612345678', userId: 'NL.987', profileName: 'Sanne', timestamp: 1764700000, type: 'text', text: 'Hoi', media: null, replyTo: null } })
  assert.equal(b.message.replyTo, 'wamid.OUT1')
  assert.deepEqual(c.message.media, { id: 'MEDIA1', mimeType: 'application/pdf', filename: 'bon.pdf' })
  assert.equal(c.message.text, 'Mijn bon')
  assert.deepEqual(d, { kind: 'reaction', from: 'whatsapp:+31612345678', targetId: 'wamid.OUT1', emoji: '👍' })
  assert.equal(e.emoji, null)
  assert.deepEqual(s1, { kind: 'status', id: 'wamid.OUT1', status: 'read', errorCode: null })
  assert.deepEqual(s2, { kind: 'status', id: 'wamid.OUT2', status: 'failed', errorCode: '131047' })
})

test('location, contacts, buttons, stickers and unknown types become readable messages', () => {
  const events = parseMetaWebhook(wrap({
    contacts: [contact],
    messages: [
      { from: '31612345678', id: 'L', timestamp: '1', type: 'location', location: { latitude: 52.37, longitude: 4.89, name: 'Winkel', address: 'Damrak 1' } },
      { from: '31612345678', id: 'K', timestamp: '1', type: 'contacts', contacts: [{ name: { formatted_name: 'Piet' }, phones: [{ phone: '+31611111111' }] }] },
      { from: '31612345678', id: 'B', timestamp: '1', type: 'button', button: { text: 'Ja graag', payload: 'yes' } },
      { from: '31612345678', id: 'I', timestamp: '1', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'x', title: 'Optie 2' } } },
      { from: '31612345678', id: 'S', timestamp: '1', type: 'sticker', sticker: { id: 'STK', mime_type: 'image/webp' } },
      { from: '31612345678', id: 'U', timestamp: '1', type: 'unsupported' },
    ],
  })) as any[]
  assert.match(events[0].message.text, /📍 Winkel, Damrak 1/)
  assert.match(events[0].message.text, /52\.37,4\.89/)
  assert.equal(events[1].message.text, '👤 Piet, +31611111111')
  assert.equal(events[2].message.text, 'Ja graag')
  assert.equal(events[3].message.text, 'Optie 2')
  assert.deepEqual(events[4].message.media, { id: 'STK', mimeType: 'image/webp' })
  assert.equal(events[5].message.text, '⚠️ Niet-ondersteund bericht')
})

test('a customer without a phone number is keyed by the BSUID', () => {
  const events = parseMetaWebhook(wrap({
    contacts: [{ profile: { name: 'Anoniem' }, user_id: 'NL.555' }],
    messages: [{ from_user_id: 'NL.555', id: 'X', timestamp: '1', type: 'text', text: { body: 'Hoi' } }],
  })) as any[]
  assert.equal(events[0].message.from, 'whatsapp:NL.555')
  assert.equal(events[0].message.profileName, 'Anoniem')
})

test('a template status update is parsed', () => {
  const events = parseMetaWebhook(wrap({ event: 'REJECTED', message_template_id: 123, message_template_name: 'heropenen', message_template_language: 'nl', reason: 'INVALID_FORMAT' }, 'message_template_status_update'))
  assert.deepEqual(events, [{ kind: 'template', templateId: '123', name: 'heropenen', language: 'nl', event: 'REJECTED', reason: 'INVALID_FORMAT' }])
})

test('rubbish gives no events instead of a crash', () => {
  assert.deepEqual(parseMetaWebhook(null), [])
  assert.deepEqual(parseMetaWebhook({ entry: 'x' }), [])
})

test('payloads address a phone number with to and a BSUID with recipient', () => {
  assert.deepEqual(textPayload('whatsapp:+31612345678', 'Hoi'), { messaging_product: 'whatsapp', recipient_type: 'individual', to: '+31612345678', type: 'text', text: { body: 'Hoi', preview_url: false } })
  const toBsuid = textPayload('whatsapp:NL.555', 'Zie https://a.nl', 'wamid.Q') as any
  assert.equal(toBsuid.recipient, 'NL.555')
  assert.equal(toBsuid.to, undefined)
  assert.equal(toBsuid.text.preview_url, true)
  assert.deepEqual(toBsuid.context, { message_id: 'wamid.Q' })
})

test('media, template, reaction, read and typing payloads', () => {
  assert.deepEqual((mediaPayload('whatsapp:+316', 'document', 'M1', { caption: 'Factuur', filename: 'Factuur-1.pdf' }) as any).document, { id: 'M1', caption: 'Factuur', filename: 'Factuur-1.pdf' })
  assert.deepEqual((mediaPayload('whatsapp:+316', 'audio', 'M2', { caption: 'x' }) as any).audio, { id: 'M2' })
  assert.deepEqual((templatePayload('whatsapp:+316', 'heropenen', 'nl', ['Sanne']) as any).template, { name: 'heropenen', language: { code: 'nl' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Sanne' }] }] })
  assert.equal((templatePayload('whatsapp:+316', 'x', 'en', []) as any).template.components, undefined)
  assert.deepEqual((reactionPayload('whatsapp:+316', 'wamid.A', '❤️') as any).reaction, { message_id: 'wamid.A', emoji: '❤️' })
  assert.deepEqual(readPayload('wamid.A'), { messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.A' })
  assert.deepEqual(typingPayload('wamid.A'), { messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.A', typing_indicator: { type: 'text' } })
})

test('a template name becomes a valid Meta name', () => {
  assert.equal(templateSlug('Gesprek heropenën!'), 'gesprek_heropenen')
  assert.equal(templateSlug('  '), 'template')
})

test('a translation must keep exactly the same variables', () => {
  assert.equal(checkPlaceholders('Hoi {{1}}, je bestelling {{2}}', 'Hi {{1}}, your order {{2}}'), null)
  assert.match(checkPlaceholders('Hoi {{1}}, je bestelling {{2}}', 'Hi {{1}}, your order') || '', /\{\{2\}\}/)
  assert.match(checkPlaceholders('Hoi {{1}}', 'Hi {{1}} {{3}}') || '', /\{\{3\}\}/)
})

test('a template body may not start or end with a variable and numbers them from 1', () => {
  assert.equal(checkTemplateBody('Hoi {{1}}, we hebben je vraag gezien.'), null)
  assert.match(checkTemplateBody('{{1}}, we hebben je vraag gezien.') || '', /beginnen/)
  assert.match(checkTemplateBody('We hebben je vraag gezien {{1}}') || '', /eindigen/)
  assert.match(checkTemplateBody('Hoi {{2}}, fijn.') || '', /\{\{1\}\}/)
  assert.match(checkTemplateBody('') || '', /leeg/)
  assert.match(checkTemplateBody('x'.repeat(1025)) || '', /1024/)
})

test('a variable with only punctuation or an emoji after it still ends the text (Meta refuses it)', () => {
  assert.match(checkTemplateBody('Hi {{1}}, there is an update on your order {{2}}!') || '', /eindigen/)
  assert.match(checkTemplateBody('Ciao {{1}}, aggiornamento sul tuo ordine {{2}}.') || '', /eindigen/)
  assert.match(checkTemplateBody('Your order {{1}} 📦') || '', /eindigen/)
  assert.match(checkTemplateBody('Your order {{1}} ?!  ') || '', /eindigen/)
  assert.equal(checkTemplateBody('Hi {{1}}, your order {{2}} has an update!'), null)
})

test('a variable with only punctuation before it still starts the text', () => {
  assert.match(checkTemplateBody('¡{{1}}, tu pedido tiene una actualización!') || '', /beginnen/)
  assert.match(checkTemplateBody('👋 {{1}}, je bestelling is onderweg.') || '', /beginnen/)
  assert.equal(checkTemplateBody('¡Hola {{1}}, tu pedido {{2}} tiene una actualización!'), null)
})

test('a corrected language must keep the variables of the Dutch text', async () => {
  const { checkLanguageBody } = await import('../lib/meta-format.ts')
  const nl = 'Hi {{1}}, je bestelling {{2}} heeft een update!'
  assert.equal(checkLanguageBody(nl, 'Hi {{1}}, your order {{2}} has an update!'), null)
  assert.match(checkLanguageBody(nl, 'Hi {{1}}, there is an update on your order {{2}}!') || '', /eindigen/)
  assert.match(checkLanguageBody(nl, 'Hallo {{1}}, deine Bestellung hat ein Update!') || '', /\{\{2\}\}/)
  // The Dutch text itself is checked against the Dutch text it replaces
  assert.equal(checkLanguageBody(nl, 'Hoi {{1}}, bestelling {{2}} heeft nieuws voor je.'), null)
  assert.match(checkLanguageBody(nl, 'Hoi {{1}}, er is nieuws over je bestelling.') || '', /\{\{2\}\}/)
})

test('a translation that breaks the rules is asked for once more, with the reason', async () => {
  const { translateChecked } = await import('../lib/meta-format.ts')
  const nl = 'Hi {{1}}, je bestelling {{2}} heeft een update!'
  const asked: Array<{ previous: string; problem: string } | null> = []
  const answers = ['Hi {{1}}, there is an update on your order {{2}}!', 'Hi {{1}}, your order {{2}} has an update!']
  const result = await translateChecked(nl, async feedback => { asked.push(feedback); return answers[asked.length - 1] })
  assert.deepEqual(result, { text: 'Hi {{1}}, your order {{2}} has an update!', problem: null })
  assert.equal(asked[0], null)
  assert.equal(asked[1]?.previous, 'Hi {{1}}, there is an update on your order {{2}}!')
  assert.match(asked[1]?.problem || '', /eindigen/)
})

test('a good translation is asked for only once; a second wrong one keeps its reason', async () => {
  const { translateChecked } = await import('../lib/meta-format.ts')
  const nl = 'Hi {{1}}, je bestelling {{2}} heeft een update!'
  let calls = 0
  const good = await translateChecked(nl, async () => { calls++; return ' Hi {{1}}, your order {{2}} has an update! ' })
  assert.equal(calls, 1)
  assert.deepEqual(good, { text: 'Hi {{1}}, your order {{2}} has an update!', problem: null })
  const bad = await translateChecked(nl, async () => 'Hi {{1}}, update on order {{2}}!')
  assert.match(bad.problem || '', /eindigen/)
  assert.equal(bad.text, 'Hi {{1}}, update on order {{2}}!')
})

test('a translation can be checked with another rule, such as the button rule', async () => {
  const { translateChecked } = await import('../lib/meta-format.ts')
  const tooLong = (t: string) => (t.length > 25 ? 'te lang' : null)
  const answers = ['I still have a question about it', 'I have a question']
  let i = 0
  const result = await translateChecked('Ik heb nog een vraag', async () => answers[i++], tooLong)
  assert.deepEqual(result, { text: 'I have a question', problem: null })
})

test('a template name Meta still holds for a deleted template is recognised', async () => {
  const { isNameBlockedError } = await import('../lib/meta-format.ts')
  assert.equal(isNameBlockedError("Meta: Invalid parameter (code 100, subcode 2388025): Message template category is invalid — You can't change the category for this message template while the existing English content is being deleted. Try again in 4 weeks or use MARKETING as the category."), true)
  assert.equal(isNameBlockedError('Meta: Invalid parameter (code 100, subcode 2388023): Message template language is being deleted — New English content can\'t be added while the existing English content is being deleted. Try again in 4 weeks or create a new message template.'), true)
  assert.equal(isNameBlockedError('Meta: Invalid parameter (code 100, subcode 2388299): Leading or Trailing Params Not Allowed'), false)
})

test('the next free template name gets a number', async () => {
  const { nextTemplateName } = await import('../lib/meta-format.ts')
  assert.equal(nextTemplateName('order_update', new Set()), 'order_update')
  assert.equal(nextTemplateName('order_update', new Set(['order_update'])), 'order_update_2')
  assert.equal(nextTemplateName('order_update', new Set(['order_update', 'order_update_2', 'order_update_3'])), 'order_update_4')
})

test('the six shop languages are offered', () => {
  assert.deepEqual(TEMPLATE_LANGUAGES.map(l => l.code), ['nl', 'en', 'de', 'fr', 'es', 'it'])
})

test('a template goes out in the customer\'s language, else English, else the source language', async () => {
  const { pickTemplateLanguage } = await import('../lib/meta-format.ts')
  assert.equal(pickTemplateLanguage(['nl', 'en', 'de'], 'de', 'nl'), 'de')
  assert.equal(pickTemplateLanguage(['nl', 'en'], 'fr', 'nl'), 'en')
  assert.equal(pickTemplateLanguage(['nl'], 'fr', 'nl'), 'nl')
  assert.equal(pickTemplateLanguage(['it'], 'fr', 'nl'), 'it')
  assert.equal(pickTemplateLanguage([], 'fr', 'nl'), null)
})

test('the variables of a template body are found and filled in', async () => {
  const { templateVariables, fillTemplate } = await import('../lib/meta-format.ts')
  assert.deepEqual(templateVariables('Hoi {{1}}, je bestelling {{2}} is {{1}}.'), ['1', '2'])
  assert.equal(fillTemplate('Hoi {{1}}, bestelling {{2}}.', { '1': 'Sanne', '2': '#1234' }), 'Hoi Sanne, bestelling #1234.')
  assert.equal(fillTemplate('Hoi {{1}}.', {}), 'Hoi {{1}}.')
})

test('a conversation key only yields a phone number when it is one', async () => {
  const { phoneFromCustomerKey } = await import('../lib/meta-format.ts')
  assert.equal(phoneFromCustomerKey('whatsapp:+31612345678'), '+31612345678')
  assert.equal(phoneFromCustomerKey('whatsapp:+31 6 1234 5678'), '+31612345678')
  assert.equal(phoneFromCustomerKey('+31612345678'), '+31612345678')
  assert.equal(phoneFromCustomerKey('whatsapp:NL.13491208655302741918'), null)
  assert.equal(phoneFromCustomerKey(''), null)
  assert.equal(phoneFromCustomerKey(null), null)
})

test('the token check says what is missing for sending', async () => {
  const { tokenProblems } = await import('../lib/meta-format.ts')
  const full = ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging']
  assert.deepEqual(tokenProblems({ is_valid: true, scopes: full, granular_scopes: [{ scope: 'whatsapp_business_messaging', target_ids: ['136'] }] }, '136'), [])
  assert.match(tokenProblems({ is_valid: true, scopes: ['business_management', 'whatsapp_business_management'] }, '136')[0], /whatsapp_business_messaging/)
  assert.match(tokenProblems({ is_valid: true, scopes: full, granular_scopes: [{ scope: 'whatsapp_business_messaging', target_ids: ['999'] }] }, '136')[0], /136/)
  assert.match(tokenProblems({ is_valid: false, scopes: full }, '136')[0], /ongeldig|verlopen/)
  assert.deepEqual(tokenProblems({ is_valid: true, scopes: full, granular_scopes: [{ scope: 'whatsapp_business_messaging' }] }, '136'), [])
})

test('a send names the Messaging account it bills, at the top level of the body', async () => {
  const { withMessagingAccount, textPayload } = await import('../lib/meta-format.ts')
  const body = withMessagingAccount(textPayload('whatsapp:+316', 'Hoi'), '1363') as any
  assert.equal(body.messaging_account_id, '1363')
  assert.equal(body.text.body, 'Hoi')
  assert.equal((withMessagingAccount(textPayload('whatsapp:+316', 'Hoi'), '') as any).messaging_account_id, undefined)
})

test('the token check lists the accounts the token may send for', async () => {
  const { messagingTargets } = await import('../lib/meta-format.ts')
  assert.deepEqual(messagingTargets({ granular_scopes: [{ scope: 'whatsapp_business_messaging', target_ids: ['1', '2'] }] }), ['1', '2'])
  assert.equal(messagingTargets({ granular_scopes: [] }), null)
})

// Meta sends "unsupported" with unsupported.type for things the Cloud API does not pass on
const unsupported = (id: string, type?: string, code = 131051) => ({
  from: '31612345678', id, timestamp: '1', type: 'unsupported',
  errors: [{ code, title: 'Message type unknown' }], ...(type ? { unsupported: { type } } : {}),
})

test('an album notice, a pin and keep-in-chat are noise: the photos of an album arrive on their own', () => {
  const events = parseMetaWebhook(wrap({
    contacts: [contact],
    messages: [unsupported('A', 'album'), unsupported('P', 'pin'), unsupported('K', 'keep_in_chat'), unsupported('E', 'edit')],
  })) as any[]
  assert.deepEqual(events.map(e => isNoiseMessage(e.message)), [true, true, true, false])
})

test('other unsupported messages say what the customer did, in Dutch', () => {
  const events = parseMetaWebhook(wrap({
    contacts: [contact],
    messages: [
      unsupported('E', 'edit'), unsupported('P', 'poll_creation'), unsupported('V', 'poll_update'),
      unsupported('I', 'image'), unsupported('G', 'group_invite'), unsupported('O', 'order'),
      unsupported('N', undefined, 131060),
    ],
  })) as any[]
  assert.match(events[0].message.text, /bewerkt/)
  assert.match(events[1].message.text, /peiling/)
  assert.match(events[2].message.text, /stemde/)
  assert.match(events[3].message.text, /opnieuw te sturen/)
  assert.match(events[4].message.text, /groep/)
  assert.equal(events[5].message.text, '⚠️ Niet-ondersteund bericht (order)')
  assert.match(events[6].message.text, /niet beschikbaar/)
  assert.equal(events[0].message.unsupportedType, 'edit')
})

test('our own notice texts are marked, so they are not translated or used to detect the language', () => {
  const events = parseMetaWebhook(wrap({
    contacts: [contact],
    messages: [unsupported('E', 'edit'), { from: '31612345678', id: 'T', timestamp: '1', type: 'text', text: { body: 'Hello there' } }],
  })) as any[]
  assert.equal(events[0].message.notice, true)
  assert.equal(events[1].message.notice, undefined)
})

test('the phone number of an order becomes a WhatsApp key: international as typed, national with the country code of the order', async () => {
  const { customerKeyFromOrderPhone } = await import('../lib/meta-format.ts')
  assert.equal(customerKeyFromOrderPhone('+31 6 12345678', 'NL'), 'whatsapp:+31612345678')
  assert.equal(customerKeyFromOrderPhone('0031612345678', 'NL'), 'whatsapp:+31612345678')
  assert.equal(customerKeyFromOrderPhone('06-12345678', 'NL'), 'whatsapp:+31612345678')
  assert.equal(customerKeyFromOrderPhone('06 12 34 56 78', 'FR'), 'whatsapp:+33612345678')
  assert.equal(customerKeyFromOrderPhone('0151 23456789', 'de'), 'whatsapp:+4915123456789')
  assert.equal(customerKeyFromOrderPhone('0470 12 34 56', 'BE'), 'whatsapp:+32470123456')
  // Without the leading 0, and already with the country code but without the +
  assert.equal(customerKeyFromOrderPhone('612345678', 'FR'), 'whatsapp:+33612345678')
  assert.equal(customerKeyFromOrderPhone('31612345678', 'NL'), 'whatsapp:+31612345678')
  // Italy has no trunk 0: a mobile number starts with 3
  assert.equal(customerKeyFromOrderPhone('347 123 4567', 'IT'), 'whatsapp:+393471234567')
  // A typed +32 wins over the country of the order
  assert.equal(customerKeyFromOrderPhone('+32 470 12 34 56', 'NL'), 'whatsapp:+32470123456')
})

test('an order phone number that cannot be made international gives no WhatsApp key', async () => {
  const { customerKeyFromOrderPhone } = await import('../lib/meta-format.ts')
  assert.equal(customerKeyFromOrderPhone('', 'NL'), null)
  assert.equal(customerKeyFromOrderPhone(null, 'NL'), null)
  assert.equal(customerKeyFromOrderPhone('12345', 'NL'), null)
  // A national number from a country without a known code
  assert.equal(customerKeyFromOrderPhone('0612345678', 'XX'), null)
  assert.equal(customerKeyFromOrderPhone('0612345678', ''), null)
})
