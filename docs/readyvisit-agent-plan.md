# MallMaze ReadyVisit Agent

## Goal

Make a local store visit easier to trust before the shopper leaves home. A shopper sends one store a product or shopping request, optionally includes a reference photo and a practical visit-support request, and receives the store's explicit answer. A request does not reserve stock, take payment, or create an order.

## First release built in this change

- Shopper request form on `reservations.html`: text, private compressed reference photo, optional browser speech transcription, chosen store, visit time, and optional practical support instructions.
- Authenticated API backed by the existing `app_state` JSON document. No relational database schema or payment/delivery behavior changes.
- Store Partner inbox at `visit-requests.html`, linked from both merchant navigation areas.
- Store inbox refresh button and one-minute polling while the page is open; shopper request history refreshes on the same interval. Email, SMS, and background push alerts are not part of this release.
- Store response options: confirm, ask for more details, or say the item cannot be confirmed. A confirmation can include item/variant, price, an optional manual set-aside time, support readiness, and a note.
- Shopper request history with store response and cancel action while unanswered. When a store asks a question, the shopper can reply in the same request and it returns to the store inbox.
- Store ownership checks on read and response routes. Shopper requests are private to the shopper and the selected store. Reference photos are compressed in the browser, limited by the API, and cleared after a store response, shopper cancellation, or 48 hours.
- Existing paid Reserve & Try remains separate. ReadyVisit creates no pickup OTP and makes no stock deduction.

## Technology path

### Stage 1: verified request workflow

Use the existing smart catalog search when a shopper describes an item. The shopper can also attach a reference image; the selected store sees it and manually confirms what it represents. Browser speech recognition can fill the request text where supported. The store remains the source of truth for availability and support.

### Stage 2: multimodal intent assistance

After pilot evidence, add an optional model adapter that can extract candidate item, size, colour, budget, and use-case fields from text, image, and speech. The assistant should ask a clarifying question when uncertain and display matches as suggestions. It must never create a stock confirmation or accessibility claim.

No vision/LLM provider is configured in this repository. This release therefore does not claim automatic image understanding or active AI inference. Do not add a paid provider key to the browser. Evaluate a small open model or a server-side provider only after privacy, latency, mobile performance, and operating cost are measured.

### Stage 3: interoperable store capabilities

Keep the internal REST request API small. Review the live Universal Commerce Protocol specification and local-services work before exposing a MallMaze visit-readiness extension. UCP is evolving; treat it as an adapter opportunity, not a dependency for the first 10 stores.

## Pilot with T-Hub

1. Select one shopping area and one category where seeing, trying, or asking a shop associate matters.
2. Onboard 10 stores without requiring a complete inventory upload. Explain that they confirm each request themselves.
3. Invite 10 shoppers for ordinary discovery and request testing. Include disabled shoppers in co-design and accessibility validation through a local disability organization; ordinary shoppers cannot validate those needs on their behalf.
4. Run the workflow for four weeks and log request time, response time, exact item accuracy, support outcome, completed visit, purchase/try outcome, shopper repeat use, and merchant effort.
5. Continue only if the store response and visit outcome are reliable enough to earn repeat use. Numeric go/no-go targets should be agreed with the pilot participants before launch; do not treat a 10-shop sample as market-size proof.

## Safety and privacy rules

- Share the request only with the shopper and chosen store.
- Do not collect diagnoses. Ask for practical instructions the shopper chooses to share.
- Show timestamps and the store's own words. Avoid a universal “accessible” label.
- Treat a requested visit time as a preference until the store confirms it.
- Treat a stock confirmation and a store-stated hold as separate claims. A stated hold is the store's manual promise; MallMaze does not lock or decrement inventory in this workflow.
- Keep payment and delivery out of the initial pilot.

## Success measures

- Share of requests answered during store hours and median first-response time.
- Accuracy of item, price, and hold details on confirmed visits.
- Share of accepted visit-support requests fulfilled as agreed.
- Completed visits, purchases/try outcomes, and shopper repeat requests.
- Merchant minutes per request and number of stores willing to continue after the pilot.

The key product measure is whether a shopper's confirmed visit worked. Listings, AI features, and store counts are supporting measures.
