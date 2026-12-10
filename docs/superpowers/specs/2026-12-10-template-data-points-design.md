# WhatsApp templates: data points and a quick-reply button

**Why:** sending a template outside the 24-hour window meant typing the customer's first name and
order number over by hand, and a template gave the customer no easy way to reopen the window.

## What it does

- **Data points.** Each template variable stands for *Voornaam*, *Bestelnummer*,
  *Track & trace-link*, or nothing (*Zelf invullen*, as before). Choosing a data point names the
  variable and fills Meta's example. Stored in `meta_templates.variables[].source`; Meta never
  knows it, so it can be set or changed on a submitted template (the braces button on a card)
  without review.
- **Filled in when sending.** Picking a template in a conversation asks
  `GET /api/meta-templates/[id]/values?conversation_id=` for the values. All come from the same,
  newest order (by order date), found the way the "Bestellingen" button finds orders (linked,
  else looked up in the shop). First name: the order's billing first name, capitalised when written
  in one case; without an order, the first word of the conversation name (not a phone number).
  Tracking link: the last tracking item of that order with a link. A value not found stays empty
  with a note; every value stays editable before sending.
- **Quick-reply button.** Optional, one per template, written in Dutch, translated with the body
  (at most 25 characters, one line, no variables; a translation that breaks this gets one more AI
  try). Sent to Meta as a `BUTTONS` component with one `QUICK_REPLY`; stored per language in
  `meta_template_languages.button`. Tapping it sends the button text as the customer's message,
  which reopens the window. Correcting a failed language keeps (and can edit) its button.

## Approaches considered

- **Quick reply vs. URL button for reopening the window:** only a reply from the customer reopens
  it, so a quick-reply button. A URL button for tracking does not fit: only the end of its URL may
  vary, and carriers use different domains. The tracking link goes in the body as a variable.
- **Filling values in the browser vs. on the server:** on the server, reusing the order lookup the
  AI drafts use, so both see the same orders.

## Left out

- More than one button, call or link buttons.
- Data points other than the three above.
