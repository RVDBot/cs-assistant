# Search by content and order number, AI sees orders and parcel status

Date: 2026-12-07. Approved by the owner in conversation ("ja").

## Intent

- Find a customer by anything in the conversation and by any of their order numbers, even when nobody
  mentioned the number in the chat.
- Let the AI answer "where is my parcel?" itself: it knows the customer's orders, sees the tracking code and
  where the parcel actually is now.
- Let the AI spot a wrong e-mail address in the order (the usual reason a customer got no confirmation or
  track & trace mail) and tell the customer.

## Goals

1. **Search** (conversation list), from 3 characters, server side:
   - name, e-mail address, phone number;
   - every message (text, Dutch translation, mail subject), not only the last one;
   - order numbers linked to the conversation;
   - a query that looks like an order number (`COM2613099`, `COM-2613099` or only the digits) and has no linked
     match is looked up in WooCommerce; the conversation whose e-mail address or phone number matches the order's
     billing details is shown, and the order is linked to it right away (unless the team removed that order from
     the conversation before);
   - archived conversations are included, with a label;
   - each result says why it was found (`Bestelling COM2613099`, or a snippet of the message).
2. **AI sees the orders** when it writes a draft:
   - before writing, orders are linked the same way as the "Bestellingen" button (auto-detect when none are
     linked, otherwise the incremental refresh, so tracking codes added later come in);
   - recent orders (newest first, at most 5, from the last 120 days) go into the prompt: number, date, status,
     products, shipping address, the e-mail address in the order, tracking code, carrier, ship date, link;
   - for parcels from the last 60 days the live status is read from the carrier: PostNL and DHL directly; for
     other carriers the text of the order's tracking link, when the page shows it without a browser (Colis Privé
     does, confirmed by the owner). A page built in the browser, landing on the home page or not opening: link and
     ship date only;
   - links the team puts in either AI box are read the same way; an unreadable page reaches the AI as "state
     nothing from it" (a PostNL link once gave only its title, and a draft named a delivery date);
   - no orders found: the prompt says so, so the AI does not pretend it looked something up.
3. **E-mail check**: the e-mail address in the order is shown next to the address the customer writes from. When
   they differ or the order address looks misspelled, and it matters (no confirmation / tracking mail), the AI tells
   the customer which address is in the order. It never says it changed it.

## Later (2026-12-07)

- Poste Italiane: its page's data address answers without a key; needs one real tracking code to build the reader.
- PostNord: needs a free key from developer.postnord.com (its page is behind bot protection and a login).
- Colis Privé becomes Paack in January 2027: check the tracking links after the switch.

## Non-goals

- No carrier account or API key; no MyParcel shipment tracking (those are our own labels).
- The AI does not change orders or e-mail addresses.
- No live status in the Bestellingen window (could come later; the data would be there).
- "Improve" (rewriting a draft) gets no order data: the draft already has it.

## Constraints

- PostNL and DHL are read from the same public addresses their tracking pages use (no key):
  - PostNL: `https://tracking.postnl.nl/track-and-trace/api/trackAndTrace/<barcode>-<country>-<postcode>?language=nl`
    → `colli[<barcode>]` with `isDelivered`, `deliveryDate`, `statusPhase.message`, `observations[]` (newest first:
    `observationDate`, `description`), `eta {type, start, end}`.
  - DHL Parcel: `https://api-gw.dhlparcel.nl/track-trace?key=<barcode>+<postcode>` → array; `deliveredAt`,
    `events[]` (oldest first: `category`, `status`, `timestamp`, `plannedDeliveryTimeframe` "start/end").
  - These are unofficial: parsing is defensive, a failure means "status unknown", never a broken draft.
  - Timeout 8 s per parcel, answers cached 10 minutes.
- A draft must not hang on the shop: linking orders is capped at 15 s, tracking at 10 s.
- Customer data goes only to the carrier that already has that parcel.

## Approaches

- **Tracking status.** Chosen: read the data the carrier's tracking page loads (owner: "check the tracking link,
  no API"). Opening the link itself shows an empty page (built in the browser). An official API needs an account
  and key, which the owner does not want.
- **How the AI gets orders.** Chosen: always in the prompt, gathered before the call: predictable and cheap. A tool
  the AI calls itself would only add something for orders the auto-detect cannot find, and makes every draft slower
  to reason about.
- **Order-number search.** Chosen: linked orders first, live WooCommerce lookup when nothing linked matches.
  Linking all orders of all customers in the background would cost many shop calls for little gain.

## Builder's calls

- Matching a phone number to an order: the last 9 digits must be equal (works for +31 6…, 06…, 0031…).
- Carrier from the provider name (PostNL / DHL variants), falling back to the barcode (`3S…` PostNL, `JVGL…`,
  `JJD…` DHL).
- Search results: at most 50, newest conversation first; order-number lookup failure shows the local results.
