import { getDb } from './db'
import { log } from './logger'

// WhatsApp templates managed at Meta (tables meta_templates / meta_template_languages).

/** Meta's verdict on a template language (APPROVED, REJECTED, PAUSED, …), from the webhook or a refresh. */
export function applyTemplateStatus(metaId: string, name: string, language: string, status: string, reason: string | null): boolean {
  const db = getDb()
  const lang = language.replace('-', '_')
  const row = db.prepare(`
    SELECT l.id FROM meta_template_languages l JOIN meta_templates t ON t.id = l.template_id
    WHERE (l.meta_id IS NOT NULL AND l.meta_id = ?) OR (t.meta_name = ? AND l.language = ?)
  `).get(metaId, name, lang) as { id: number } | undefined
  if (!row) {
    log('info', 'whatsapp', `Templatestatus voor onbekende template: ${name} (${language}) ${status}`)
    return false
  }
  db.prepare('UPDATE meta_template_languages SET status = ?, reason = ?, meta_id = COALESCE(meta_id, ?) WHERE id = ?')
    .run(status, reason && reason !== 'NONE' ? reason : null, metaId || null, row.id)
  log(status === 'REJECTED' ? 'error' : 'info', 'whatsapp', `Template ${name} (${language}): ${status}`, reason ? { reason } : undefined)
  return true
}
