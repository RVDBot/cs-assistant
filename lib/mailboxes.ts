// Which mail folders an account polls, and what a mail tells about itself. Without
// imports, so tests/ can load this file directly with `node --test`.

/** The folders in the account's mailbox field: split by comma or new line; none is the inbox. */
export function parseMailboxes(text: string | null | undefined): string[] {
  const boxes = [...new Set((text || '').split(/[,\n]/).map(b => b.trim()).filter(Boolean))]
  return boxes.length ? boxes : ['INBOX']
}

/** The Message-IDs a mail answers: In-Reply-To first, then those in References. */
export function referencedIds(inReplyTo: string | null | undefined, references: string | null | undefined): string[] {
  const ids = `${inReplyTo || ''} ${references || ''}`.match(/<[^<>\s]+>/g) || []
  return [...new Set(ids)]
}

/**
 * The customer's name from a website form mail ("New message from …", "Help request from …",
 * "Return request received from …"), or '' when it is not a form mail.
 */
export function formCustomerName(subject: string | null | undefined, text: string | null | undefined): string {
  const fromSubject = (subject || '').match(/^\s*(?:new message|help request|return request)\s+from\s+(.+?)\s*$/i)
  const fromText = (text || '').match(/^\s*(?:help|return) request (?:received )?from\s+(.+?)\s*$/im)
  const name = (fromSubject?.[1] || fromText?.[1] || '').replace(/[.:;,]+$/, '').trim()
  return name.slice(0, 80)
}
