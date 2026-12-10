import { getDb } from './db'
import { log } from './logger'
import { createMetaTemplate, editMetaTemplate, listMetaTemplates, deleteMetaTemplate } from './meta'
import { checkLanguageBody, checkPlaceholders, checkTemplateBody, isNameBlockedError, nextTemplateName, templateSlug, templateVariables, TEMPLATE_LANGUAGES } from './meta-format'
import { checkButtonText, isDataPoint, DATA_POINTS, type DataPoint } from './template-fields'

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


/** `source`: the data point the value is filled in from when sending (null: the team types it) */
export interface TemplateVariable { key: string; label: string; example: string; source?: DataPoint | null }
export interface TemplateLanguageRow { id: number; language: string; body: string; button: string | null; status: string; reason: string | null; meta_id: string | null }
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
    languages: db.prepare('SELECT id, language, body, button, status, reason, meta_id FROM meta_template_languages WHERE template_id = ? ORDER BY id').all(t.id) as TemplateLanguageRow[],
  }))
}

export function getTemplate(id: number): MetaTemplateRow | null {
  return listTemplates().find(t => t.id === id) ?? null
}

/** Every rule Meta would reject a submission on, checked before anything is sent. Null when fine. */
export function validateSubmission(input: { name: string; bodies: Record<string, string>; variables: TemplateVariable[]; buttons?: Record<string, string> }): string | null {
  if (!input.name.trim()) return 'Geef de template een naam'
  const source = input.bodies.nl
  if (!source) return 'De Nederlandse tekst ontbreekt'
  // A button is optional; with one, every language has it in its own words
  const buttons = input.buttons || {}
  const hasButton = !!buttons.nl?.trim()
  if (!hasButton && Object.values(buttons).some(b => b?.trim())) return 'Geef de knop ook een Nederlandse tekst'
  for (const [lang, body] of Object.entries(input.bodies)) {
    if (!TEMPLATE_LANGUAGES.some(l => l.code === lang)) return `Onbekende taal: ${lang}`
    const label = TEMPLATE_LANGUAGES.find(l => l.code === lang)!.label
    const bodyError = checkTemplateBody(body)
    if (bodyError) return `${label}: ${bodyError}`
    if (lang !== 'nl') {
      const placeholderError = checkPlaceholders(source, body)
      if (placeholderError) return `${label}: ${placeholderError}`
    }
    if (hasButton) {
      const buttonError = checkButtonText(buttons[lang] || '')
      if (buttonError) return `${label}: ${buttonError}`
    }
  }
  for (const key of templateVariables(source)) {
    if (!input.variables.find(v => v.key === key)?.example?.trim()) return `Geef een voorbeeldwaarde voor {{${key}}} (Meta vraagt daarom)`
  }
  return null
}

/** Names in use by our templates, and names of templates deleted at Meta (Meta keeps those for weeks). */
function takenNames(): Set<string> {
  const db = getDb()
  const rows = db.prepare('SELECT meta_name FROM meta_templates UNION SELECT meta_name FROM meta_deleted_names').all() as { meta_name: string }[]
  return new Set(rows.map(r => r.meta_name))
}

type LanguageSubmission = { language: string; category: 'UTILITY' | 'MARKETING'; body: string; examples: string[]; button: string | null }

/**
 * Creates one language of a template at Meta. When Meta still holds the name for a deleted
 * template and nothing of this template was accepted under it yet, the template moves to the next
 * free name (order_update_2) and tries once more.
 */
async function createLanguage(templateId: number, submission: LanguageSubmission): Promise<{ id: string; status: string }> {
  const db = getDb()
  const template = db.prepare('SELECT name, meta_name FROM meta_templates WHERE id = ?').get(templateId) as { name: string; meta_name: string }
  try {
    return await createMetaTemplate({ name: template.meta_name, ...submission })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    const accepted = db.prepare('SELECT 1 FROM meta_template_languages WHERE template_id = ? AND meta_id IS NOT NULL').get(templateId)
    if (!isNameBlockedError(message) || accepted) throw e
    db.prepare('INSERT OR IGNORE INTO meta_deleted_names (meta_name) VALUES (?)').run(template.meta_name)
    const fresh = nextTemplateName(templateSlug(template.name), takenNames())
    db.prepare('UPDATE meta_templates SET meta_name = ? WHERE id = ?').run(fresh, templateId)
    log('info', 'whatsapp', `Templatenaam ${template.meta_name} houdt Meta nog vast voor een verwijderde template; verder als ${fresh}`)
    return await createMetaTemplate({ name: fresh, ...submission })
  }
}

/** What a variable stands for: a data point (named after it unless given a name) or a free label. */
function variableMeaning(key: string, v: Partial<TemplateVariable> | undefined): { label: string; source: DataPoint | null } {
  const source = isDataPoint(v?.source) ? v!.source! : null
  const label = v?.label?.trim() || (source ? DATA_POINTS.find(d => d.value === source)!.label : `Variabele ${key}`)
  return { label, source }
}

/**
 * What each variable of a submitted template stands for. Only ours: Meta does not know it, so it
 * changes nothing there and needs no review. The examples stay as they were submitted.
 */
export function setTemplateVariables(id: number, input: Partial<TemplateVariable>[]): MetaTemplateRow | null {
  const template = getTemplate(id)
  if (!template) return null
  const variables = template.variables.map(v => ({ ...v, ...variableMeaning(v.key, input.find(x => x?.key === v.key) || v) }))
  getDb().prepare('UPDATE meta_templates SET variables = ? WHERE id = ?').run(JSON.stringify(variables), id)
  return getTemplate(id)
}

/** Stores the template and submits every language to Meta at once; each language gets its status. */
export async function createAndSubmit(input: { name: string; category: 'UTILITY' | 'MARKETING'; bodies: Record<string, string>; variables: TemplateVariable[]; buttons?: Record<string, string> }): Promise<MetaTemplateRow> {
  const db = getDb()
  // A name Meta already has, or still holds for a deleted template: numbered
  const metaName = nextTemplateName(templateSlug(input.name), takenNames())
  const variables = templateVariables(input.bodies.nl).map(key => {
    const v = input.variables.find(x => x.key === key)
    return { key, ...variableMeaning(key, v), example: v?.example?.trim() || '' }
  })
  const hasButton = !!input.buttons?.nl?.trim()
  const templateId = Number(db.prepare('INSERT INTO meta_templates (name, meta_name, category, source_language, variables) VALUES (?, ?, ?, ?, ?)')
    .run(input.name.trim(), metaName, input.category, 'nl', JSON.stringify(variables)).lastInsertRowid)
  const examples = variables.map(v => v.example)
  for (const [language, body] of Object.entries(input.bodies)) {
    const button = hasButton ? input.buttons![language].trim() : null
    const rowId = Number(db.prepare('INSERT INTO meta_template_languages (template_id, language, body, button, status) VALUES (?, ?, ?, ?, ?)')
      .run(templateId, language, body.trim(), button, 'PENDING').lastInsertRowid)
    try {
      const result = await createLanguage(templateId, { language, category: input.category, body: body.trim(), examples, button })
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
export function validateCorrection(template: MetaTemplateRow | null, language: string, body: string, button: string | null = null): string | null {
  if (!template) return 'Template niet gevonden'
  const row = template.languages.find(l => l.language === language)
  if (!row) return `Deze template heeft geen taal ${language}`
  if (!CORRECTABLE.has(row.status)) return 'Alleen een taal met een fout of afwijzing kun je aanpassen'
  const problem = checkLanguageBody(sourceBody(template, row), body)
  if (problem) return problem
  if (button?.trim()) {
    const buttonError = checkButtonText(button)
    if (buttonError) return buttonError
  }
  if (templateVariables(body).length && template.variables.some(v => !v.example)) return 'Deze template heeft geen voorbeeldwaarden voor de variabelen; maak hem opnieuw aan met "Nieuw"'
  return null
}

/**
 * Submits the corrected text for one language: a language Meta never accepted is created, a
 * rejected one is edited at Meta (it keeps its id). Either way it goes back into review; a new
 * error is stored on the language like the first time.
 */
export async function resubmitLanguage(templateId: number, language: string, body: string, button: string | null = null): Promise<MetaTemplateRow> {
  const db = getDb()
  const template = getTemplate(templateId)!
  const row = template.languages.find(l => l.language === language)!
  const text = body.trim()
  const buttonText = button?.trim() || null
  const examples = template.variables.map(v => v.example)
  try {
    if (row.meta_id) {
      await editMetaTemplate(row.meta_id, { body: text, examples, button: buttonText })
      db.prepare("UPDATE meta_template_languages SET body = ?, button = ?, status = 'PENDING', reason = NULL WHERE id = ?").run(text, buttonText, row.id)
    } else {
      const result = await createLanguage(templateId, { language, category: template.category === 'MARKETING' ? 'MARKETING' : 'UTILITY', body: text, examples, button: buttonText })
      db.prepare('UPDATE meta_template_languages SET body = ?, button = ?, meta_id = ?, status = ?, reason = NULL WHERE id = ?').run(text, buttonText, result.id || null, result.status || 'PENDING', row.id)
    }
    log('info', 'whatsapp', `Template "${template.name}" (${language}) opnieuw ingediend bij Meta`)
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    db.prepare("UPDATE meta_template_languages SET body = ?, button = ?, status = 'ERROR', reason = ? WHERE id = ?").run(text, buttonText, reason, row.id)
    log('error', 'whatsapp', `Template "${template.name}" (${language}) opnieuw indienen mislukt`, { reason })
  }
  return getTemplate(templateId)!
}

/** Why the template cannot be submitted again as a whole, or null: only when no language got through. */
export function validateResubmitAll(template: MetaTemplateRow | null): string | null {
  if (!template) return 'Template niet gevonden'
  if (!template.languages.length || template.languages.some(l => l.status !== 'ERROR' || l.meta_id)) return 'Alleen een template waarvan geen enkele taal is ingediend kun je in zijn geheel opnieuw indienen'
  return null
}

/** Every language of a template that failed as a whole (wrong name, no connection) submitted again, as stored. */
export async function resubmitAll(templateId: number): Promise<MetaTemplateRow> {
  const db = getDb()
  const template = getTemplate(templateId)!
  const examples = template.variables.map(v => v.example)
  const category = template.category === 'MARKETING' ? 'MARKETING' : 'UTILITY'
  // The source language first: a name Meta refuses is then replaced before the translations go
  const ordered = [...template.languages].sort((a, b) => Number(b.language === template.source_language) - Number(a.language === template.source_language))
  for (const row of ordered) {
    try {
      const result = await createLanguage(templateId, { language: row.language, category, body: row.body, examples, button: row.button })
      db.prepare('UPDATE meta_template_languages SET meta_id = ?, status = ?, reason = NULL WHERE id = ?').run(result.id || null, result.status || 'PENDING', row.id)
    } catch (e) {
      db.prepare("UPDATE meta_template_languages SET status = 'ERROR', reason = ? WHERE id = ?").run(e instanceof Error ? e.message : String(e), row.id)
    }
  }
  log('info', 'whatsapp', `Template "${template.name}" opnieuw ingediend bij Meta`, { languages: ordered.map(l => l.language) })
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
    const button = t.components?.find(c => c.type === 'BUTTONS')?.buttons?.find(b => b.type === 'QUICK_REPLY')?.text || null
    db.prepare('INSERT OR IGNORE INTO meta_template_languages (template_id, language, body, button, meta_id, status, reason) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(tpl.id, lang, body, button, t.id, t.status, t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null)
    imported++
  }
  return { updated, imported }
}

export async function deleteTemplate(id: number): Promise<void> {
  const template = getTemplate(id)
  if (!template) return
  if (template.languages.some(l => l.meta_id)) {
    await deleteMetaTemplate(template.meta_name)
    // Meta keeps the name for weeks: a new template must not get it
    getDb().prepare('INSERT OR IGNORE INTO meta_deleted_names (meta_name) VALUES (?)').run(template.meta_name)
  }
  getDb().prepare('DELETE FROM meta_templates WHERE id = ?').run(id)
}
