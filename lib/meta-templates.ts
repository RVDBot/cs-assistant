import { getDb } from './db'
import { log } from './logger'
import { createMetaTemplate, editMetaTemplate, listMetaTemplates, deleteMetaTemplate } from './meta'
import { checkLanguageBody, checkPlaceholders, checkTemplateBody, templateSlug, templateVariables, TEMPLATE_LANGUAGES } from './meta-format'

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

// --- Templates written in one language, translated, submitted at once ---


export interface TemplateVariable { key: string; label: string; example: string }
export interface TemplateLanguageRow { id: number; language: string; body: string; status: string; reason: string | null; meta_id: string | null }
export interface MetaTemplateRow {
  id: number; name: string; meta_name: string; category: string; source_language: string
  variables: TemplateVariable[]; languages: TemplateLanguageRow[]; created_at: string
}

export function listTemplates(): MetaTemplateRow[] {
  const db = getDb()
  const templates = db.prepare('SELECT * FROM meta_templates ORDER BY created_at DESC').all() as Array<Omit<MetaTemplateRow, 'variables' | 'languages'> & { variables: string }>
  return templates.map(t => ({
    ...t,
    variables: JSON.parse(t.variables || '[]'),
    languages: db.prepare('SELECT id, language, body, status, reason, meta_id FROM meta_template_languages WHERE template_id = ? ORDER BY id').all(t.id) as TemplateLanguageRow[],
  }))
}

export function getTemplate(id: number): MetaTemplateRow | null {
  return listTemplates().find(t => t.id === id) ?? null
}

/** Every rule Meta would reject a submission on, checked before anything is sent. Null when fine. */
export function validateSubmission(input: { name: string; bodies: Record<string, string>; variables: TemplateVariable[] }): string | null {
  if (!input.name.trim()) return 'Geef de template een naam'
  const source = input.bodies.nl
  if (!source) return 'De Nederlandse tekst ontbreekt'
  for (const [lang, body] of Object.entries(input.bodies)) {
    if (!TEMPLATE_LANGUAGES.some(l => l.code === lang)) return `Onbekende taal: ${lang}`
    const label = TEMPLATE_LANGUAGES.find(l => l.code === lang)!.label
    const bodyError = checkTemplateBody(body)
    if (bodyError) return `${label}: ${bodyError}`
    if (lang !== 'nl') {
      const placeholderError = checkPlaceholders(source, body)
      if (placeholderError) return `${label}: ${placeholderError}`
    }
  }
  for (const key of templateVariables(source)) {
    if (!input.variables.find(v => v.key === key)?.example?.trim()) return `Geef een voorbeeldwaarde voor {{${key}}} (Meta vraagt daarom)`
  }
  return null
}

/** Stores the template and submits every language to Meta at once; each language gets its status. */
export async function createAndSubmit(input: { name: string; category: 'UTILITY' | 'MARKETING'; bodies: Record<string, string>; variables: TemplateVariable[] }): Promise<MetaTemplateRow> {
  const db = getDb()
  let metaName = templateSlug(input.name)
  // A name Meta already has (or had) for another template: number it
  for (let i = 2; db.prepare('SELECT 1 FROM meta_templates WHERE meta_name = ?').get(metaName); i++) metaName = `${templateSlug(input.name)}_${i}`
  const variables = templateVariables(input.bodies.nl).map(key => {
    const v = input.variables.find(x => x.key === key)
    return { key, label: v?.label?.trim() || `Variabele ${key}`, example: v?.example?.trim() || '' }
  })
  const templateId = Number(db.prepare('INSERT INTO meta_templates (name, meta_name, category, source_language, variables) VALUES (?, ?, ?, ?, ?)')
    .run(input.name.trim(), metaName, input.category, 'nl', JSON.stringify(variables)).lastInsertRowid)
  const examples = variables.map(v => v.example)
  for (const [language, body] of Object.entries(input.bodies)) {
    const rowId = Number(db.prepare('INSERT INTO meta_template_languages (template_id, language, body, status) VALUES (?, ?, ?, ?)')
      .run(templateId, language, body.trim(), 'PENDING').lastInsertRowid)
    try {
      const result = await createMetaTemplate({ name: metaName, language, category: input.category, body: body.trim(), examples })
      db.prepare('UPDATE meta_template_languages SET meta_id = ?, status = ? WHERE id = ?').run(result.id || null, result.status || 'PENDING', rowId)
    } catch (e) {
      db.prepare("UPDATE meta_template_languages SET status = 'ERROR', reason = ? WHERE id = ?").run(e instanceof Error ? e.message : String(e), rowId)
    }
  }
  log('info', 'whatsapp', `Template "${input.name}" ingediend bij Meta`, { languages: Object.keys(input.bodies) })
  return getTemplate(templateId)!
}

// --- One language that failed or was rejected, corrected and submitted again ---

const CORRECTABLE = new Set(['ERROR', 'REJECTED'])

/** The text the other languages are checked against: the source language's, else the row's own. */
function sourceBody(template: MetaTemplateRow, row: TemplateLanguageRow): string {
  return template.languages.find(l => l.language === template.source_language)?.body || row.body
}

/** Why this corrected text cannot be submitted, or null when it can. */
export function validateCorrection(template: MetaTemplateRow | null, language: string, body: string): string | null {
  if (!template) return 'Template niet gevonden'
  const row = template.languages.find(l => l.language === language)
  if (!row) return `Deze template heeft geen taal ${language}`
  if (!CORRECTABLE.has(row.status)) return 'Alleen een taal met een fout of afwijzing kun je aanpassen'
  const problem = checkLanguageBody(sourceBody(template, row), body)
  if (problem) return problem
  if (templateVariables(body).length && template.variables.some(v => !v.example)) return 'Deze template heeft geen voorbeeldwaarden voor de variabelen; maak hem opnieuw aan met "Nieuw"'
  return null
}

/**
 * Submits the corrected text for one language: a language Meta never accepted is created, a
 * rejected one is edited at Meta (it keeps its id). Either way it goes back into review; a new
 * error is stored on the language like the first time.
 */
export async function resubmitLanguage(templateId: number, language: string, body: string): Promise<MetaTemplateRow> {
  const db = getDb()
  const template = getTemplate(templateId)!
  const row = template.languages.find(l => l.language === language)!
  const text = body.trim()
  const examples = template.variables.map(v => v.example)
  try {
    if (row.meta_id) {
      await editMetaTemplate(row.meta_id, { body: text, examples })
      db.prepare("UPDATE meta_template_languages SET body = ?, status = 'PENDING', reason = NULL WHERE id = ?").run(text, row.id)
    } else {
      const result = await createMetaTemplate({ name: template.meta_name, language, category: template.category === 'MARKETING' ? 'MARKETING' : 'UTILITY', body: text, examples })
      db.prepare('UPDATE meta_template_languages SET body = ?, meta_id = ?, status = ?, reason = NULL WHERE id = ?').run(text, result.id || null, result.status || 'PENDING', row.id)
    }
    log('info', 'whatsapp', `Template "${template.name}" (${language}) opnieuw ingediend bij Meta`)
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    db.prepare("UPDATE meta_template_languages SET body = ?, status = 'ERROR', reason = ? WHERE id = ?").run(text, reason, row.id)
    log('error', 'whatsapp', `Template "${template.name}" (${language}) opnieuw indienen mislukt`, { reason })
  }
  return getTemplate(templateId)!
}

/** Fetches every template's status from Meta; templates made elsewhere (WhatsApp Manager) are added. */
export async function syncTemplates(): Promise<{ updated: number; imported: number }> {
  const db = getDb()
  let updated = 0
  let imported = 0
  for (const t of await listMetaTemplates()) {
    const lang = t.language.replace('-', '_')
    if (applyTemplateStatus(t.id, t.name, lang, t.status, t.rejected_reason ?? null)) { updated++; continue }
    const body = t.components?.find(c => c.type === 'BODY')?.text
    if (!body) continue
    let tpl = db.prepare('SELECT id FROM meta_templates WHERE meta_name = ?').get(t.name) as { id: number } | undefined
    if (!tpl) {
      const variables = templateVariables(body).map(key => ({ key, label: `Variabele ${key}`, example: '' }))
      tpl = { id: Number(db.prepare('INSERT INTO meta_templates (name, meta_name, category, source_language, variables) VALUES (?, ?, ?, ?, ?)')
        .run(t.name, t.name, t.category || 'UTILITY', lang, JSON.stringify(variables)).lastInsertRowid) }
    }
    db.prepare('INSERT OR IGNORE INTO meta_template_languages (template_id, language, body, meta_id, status, reason) VALUES (?, ?, ?, ?, ?, ?)')
      .run(tpl.id, lang, body, t.id, t.status, t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null)
    imported++
  }
  return { updated, imported }
}

export async function deleteTemplate(id: number): Promise<void> {
  const template = getTemplate(id)
  if (!template) return
  if (template.languages.some(l => l.meta_id)) await deleteMetaTemplate(template.meta_name)
  getDb().prepare('DELETE FROM meta_templates WHERE id = ?').run(id)
}
