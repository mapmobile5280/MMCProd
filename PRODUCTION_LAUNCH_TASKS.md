# Production Launch Tasks

**Site:** https://mapmobileco.vercel.app  
**Updated:** 2026-12-20  
**Goal:** Make payments, products, shipping and booking fully work before hiring staff.

---

## 1. Core launch blockers (do first)

These items stop the public site from taking real orders or notifying customers.

### Payments — Stripe is still in test mode

- [ ] Set `STRIPE_SECRET_KEY` to a live key (`sk_live_...` or `rk_live_...`) in Vercel Production.
- [ ] Set `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` to the matching live publishable key (`pk_live_...`).
- [ ] Redeploy after changing the keys.
- [ ] Confirm the live site no longer returns: `Card payments are not available: this server has no live Stripe key.`
- [ ] Register the live webhook at `https://mapmobileco.vercel.app/api/webhook/stripe`.
- [ ] Set the live `STRIPE_WEBHOOK_SECRET` from that webhook endpoint.
- [ ] Enable these webhook events:
  - `payment_intent.succeeded`
  - `checkout.session.completed`
  - `checkout.session.async_payment_succeeded`
  - `charge.refunded`
  - `refund.created`, `refund.updated`, `refund.failed`
  - `charge.dispute.created`
- [ ] Verify the live webhook secret matches. Test events are ignored when the server has a live key.
- [ ] Run one small real-card order and one real refund. Check Stripe, the booking record, the payment ledger, stock and the admin order screen.
- [ ] Test all payment paths live: full payment, 30% deposit, pay-on-arrival (30% + $10 fee), split payment and in-store split payment.
- [ ] Confirm receipts come from Stripe and the customer portal is enabled if customers should manage cards there.

### Tax

- [x] Fix the Colorado fallback rate so it applies when Stripe Tax reports no registration.
- [x] Charge Colorado retail delivery fee once ($0.31 in tax, not again in shipping).
- [ ] Decide how to collect tax outside Colorado. The fallback covers Colorado only (8.81%); other states currently calculate $0 sales tax.
- [ ] If shipping nationwide, register for sales tax in the required states or restrict shipping to Colorado.
- [ ] Confirm the Stripe Tax registrations in the live Stripe account match the policy above.
- [ ] Review the fallback rate: `CO_TAX_FALLBACK_RATE_PERCENT` (optional override, default 8.81) and `TAX_FALLBACK_STATES` (default `CO`).

### Email and SMS — confirmations are not configured in production

- [ ] Add `RESEND_API_KEY` in Vercel Production.
- [ ] Add `RESEND_FROM_EMAIL` using a verified sending domain (for example `MAPmobile <install@MAPmobileco.com>`).
- [ ] Send a test appointment confirmation, reminder and reschedule notice.
- [ ] Test guest access codes, contact-form notifications, admin messages and password reset/verification mail.
- [ ] Add `SURGE_API_KEY` in Vercel Production for appointment SMS.
- [ ] Add `SURGE_ACCOUNT_ID` only if the key can see more than one Surge account.
- [ ] Confirm SMS opt-out language and opt-out handling.
- [ ] Check Supabase Auth email delivery and rate limits for signup, verification and password reset.

### Shipping

- [x] Backfill product weights from the dealer catalog: 1,439 of 1,441 active products now have a weight.
- [x] Stop charging the Colorado retail delivery fee twice.
- [ ] Set a real weight for `Viper 350 PLUS — 1-Way Security and Keyless Entry Kit` (currently uses the 2.5 lb fallback). `Digital Test Product` is digital and needs no weight.
- [ ] Decide on UPS live rates. UPS keys are not set in production, so checkout uses the internal rate table and shows the standard-shipping notice.
- [ ] If live UPS rates are wanted, add `UPS_CLIENT_ID`, `UPS_CLIENT_SECRET`, `UPS_ACCOUNT_NUMBER`, `UPS_SHIPPER_NAME`, `UPS_SHIPPER_ADDRESS`, `UPS_SHIPPER_CITY`, `UPS_SHIPPER_STATE`, `UPS_SHIPPER_ZIP`, `UPS_SHIPPER_COUNTRY` and `UPS_ENV=production`.
- [ ] Review the rate table: base fee $15, $0.85/lb, $6.50 residential surcharge. The standard row currently covers every state.
- [ ] Decide whether the shop buys shipping labels in a carrier portal. The site does not buy labels or create carrier tracking numbers yet.
- [ ] Update the shipping policy if it promises tracking emails that the site cannot send.

### Booking

- [x] Read availability through a server API so the browser can see all booked slots.
- [x] Block slots for confirmed and in-progress jobs, including a booking with only the 30% deposit paid.
- [x] Stop cancelled and completed jobs from blocking slots.
- [x] Recheck the slot on the server when a new order starts and when a customer reschedules.
- [ ] Add a database-level slot lock or transaction so two requests at the exact same moment cannot both pass the slot check.
- [ ] Clean up demo and duplicate legacy bookings before launch. Example: two confirmed jobs share `2026-11-27 08:00 AM - 09:00 AM`.
- [ ] Test booking, reschedule, customer edit, cancel and late-change fee with real accounts on production.
- [ ] Confirm the Vercel cron jobs run and authenticate with `CRON_SECRET`: appointment reminders, birthday gifts and expired holds.
- [ ] If auto-dispatch is enabled, set `AUTO_DISPATCH_CRON_SECRET` and test assignment.

### Maps and contact details

- [ ] Add `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` in Vercel Production. Without it, the service map and tracking map use `pk.no-mapbox-token`.
- [ ] Add `MAPBOX_ACCESS_TOKEN` for server-side technician routing if routing is enabled.
- [ ] Replace the placeholder home-page phone link `tel:+15551234567` with `BUSINESS_PHONE_TEL`.
- [ ] Check the support inbox: the site shows both `support@MAPmobile.com` and `install@MAPmobileco.com`. Pick one public support address.

### Core smoke test before hiring

- [ ] Add an in-stock physical product to the cart.
- [ ] Enter a Denver address and confirm shipping and tax totals.
- [ ] Pay with a live card. Confirm the webhook settles the order and stock drops once.
- [ ] Confirm the order in the admin console.
- [ ] Test a 30% deposit booking and a pay-on-arrival booking.
- [ ] Test split payment and a refund.
- [ ] Confirm the appointment email and SMS arrive.
- [ ] Confirm a booked slot is unavailable to a second customer.
- [ ] Confirm the product page shows no test or missing-image items.
- [ ] Confirm a digital product can be bought, or hide the digital test product.

---

## 2. What was fixed in this pass

- `src/lib/stripe-tax.ts`: reads `taxability_reason` from Stripe's tax breakdown and applies the Colorado fallback correctly.
- `src/lib/shipping-rate-match.ts`: no longer adds the Colorado retail delivery fee to shipping; the tax line adds it once.
- `src/lib/availability-server.ts` and `src/app/api/availability/route.ts`: server-side availability with safe slot blocking and overlap checks.
- `src/lib/availability.ts`: availability now comes from the server API instead of a blocked browser query.
- `src/app/api/create-payment-intent/route.ts` and `src/lib/customer-booking-edit.ts`: reject a slot that is already taken.
- `src/app/api/confirm-payment/route.ts`: lowers stock immediately after confirmation; the stock function is idempotent, so the webhook cannot lower it twice.
- `migrations/2026-12-20_core_shop_fixes.sql`: backfilled product weights and cleared the duplicate Colorado fee from shipping rows.
- Tests: 225 pass, including new slot tests. Typecheck passes.

---

## 3. Other tasks site-wide (after the core flow is live)

### Storefront content and catalog

- [ ] Remove or deactivate `Digital Test Product` from the public catalog before launch.
- [ ] Add real product images for `Soundstream SM-5.1500D` and `PAC-Audio LP5-4`; confirm the fallback image is acceptable in the meantime.
- [ ] Review the 100 active products with zero stock. Hide them, restock them or keep them visible with an out-of-stock label.
- [ ] Audit catalog prices, brands, categories, subcategories and descriptions.
- [ ] Audit product weights for the highest-value and heaviest items.
- [ ] Confirm catalog editing in the admin console writes the right fields and refreshes the storefront.
- [ ] Add SEO metadata and Open Graph images for home, products, book, checkout, about, contact, installations, warranty and policy pages. Most pages currently use the default site title.
- [ ] Verify `sitemap.xml` and `robots.txt` list the launch pages and canonical domain.
- [ ] Add structured data for the local business and products if wanted.

### Policies and legal content

- [ ] Review Shipping Policy against the real checkout, carrier and tracking process.
- [ ] Review Refund Policy, Terms of Service, Privacy Policy, Cookie Policy and Warranty pages with the business owner or counsel.
- [ ] Fix the Shipping Policy “Last updated” date; it currently changes on every render.
- [ ] Publish business license, insurance and warranty contact details only if verified.
- [ ] Check the cookie banner and analytics/consent behavior.

### Customer accounts and authentication

- [ ] Test customer signup, login, Google sign-in, email verification and password reset on production.
- [ ] Confirm customer accounts cannot become staff accounts and staff accounts cannot use Google customer sign-in. (RBAC and separation triggers are live; test the UI paths.)
- [ ] Review `/api/auth/signup-fallback` and `ALLOW_UNCONFIRMED_SIGNUP` before enabling anything that bypasses email verification.
- [ ] Test the profile-completion gate on checkout and booking.
- [ ] Test customer dashboard: orders, bookings, jobs, favorites, payment methods and profile.
- [ ] Test guest order lookup, claim flow and tracking link.
- [ ] Test saved-card consent, card-on-file default and card removal.
- [ ] Confirm account deletion/privacy request handling.

### Admin, RBAC and ERP

- [ ] Test each staff type and access level 1–3: Installer, Sales, Manager, Supervisor, Operations and Admin Operations.
- [ ] Confirm each role sees only the tools its permissions allow, and server routes reject the rest.
- [ ] Test staff create, role/access update, archive and protected Admin Operations/Developer accounts.
- [ ] Test ERP terminal credentials, terminal PIN/employee number and ERP screens.
- [ ] Test admin promos, live orders, messages, installations, install views, job console, site settings, diagnostics and audit trail.
- [ ] Set `VERCEL_API_TOKEN`, `VERCEL_PROJECT_ID` and `VERCEL_TEAM_ID` only if the admin site page should read deployment data.
- [ ] Confirm staff work-email rules and Google staff-door behavior.
- [ ] Review access-level rules with the owner before giving out level 3.

### Technician hub and dispatch

- [ ] Test installer login, job list, accept, en route, arrive, start, complete and undo arrival.
- [ ] Test technician location sharing, live tracking, customer call/message/radio and voice notes.
- [ ] Test technician add-on payment charge and confirmation.
- [ ] Test availability settings and blocked dates from the admin console.
- [ ] Test auto-dispatch and release-expired-jobs flows.
- [ ] Test Mapbox maps for technician routing and tracking.
- [ ] Confirm technician pay, commissions or tips are handled outside the site or add that feature.

### Payments and accounting follow-up

- [ ] Test in-store split payment with card, cash and gift/store credit.
- [ ] Test restocking fee charge, card hold capture and late-reschedule fee.
- [ ] Test return, exchange and store-credit flows end to end.
- [ ] Confirm Stripe payout bank account, statement descriptor and tax reporting.
- [ ] Add a simple daily reconciliation view if the owner needs sales, tax, fees and refunds in one place.
- [ ] Review `/api/errors`, admin diagnostics and payment logs for live failures.

### Maps, data and “no mock data” rule

- [ ] Remove demo/sample bookings and demo customers before launch if they are not real history.
- [ ] Confirm the home map, installations map and live updates use real jobs only, with no jitter or demo markers.
- [ ] Confirm customer addresses are blurred to about 1 mile on public maps.
- [ ] Test ZIP service-area checks and out-of-area messaging.
- [ ] Confirm live updates refresh from real job data.

### AI assistant, voice and other optional keys

- [ ] Assistant is not configured in production. Add `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_TTS_MODEL` and `OPENAI_TTS_VOICE`, or hide the assistant widget while unconfigured.
- [ ] Voice notes/assistant voice need `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` if enabled.
- [ ] Optional background music keys are not set; leave off unless wanted.
- [ ] Confirm the assistant never quotes unverified prices, stock or appointment times.

### Operations, monitoring and security

- [ ] Add an uptime/health check and alerting for checkout, webhook and database failures.
- [ ] Run and verify a database backup and restore drill.
- [ ] Confirm `.env.local` and production secrets are not in Git or logs.
- [ ] Confirm dev-only endpoints are off in production: `DEV_GEO_JOYSTICK`, `/api/dev/tech-location` and `ALLOW_TEST_PROFILES`.
- [ ] Confirm rate limits work for contact, payment, promo and guest access routes.
- [ ] Confirm Stripe webhook retries are visible and failed events can be replayed.
- [ ] Confirm Vercel cron logs and `CRON_SECRET` rotation plan.
- [ ] Add a short incident checklist: who watches orders, refunds and failed emails.

### Visual and accessibility QA

- [ ] Check all public pages on phone and desktop.
- [ ] Check loading, empty, error and declined-card states.
- [ ] Check keyboard navigation, focus states, contrast and form labels.
- [ ] Check browser console and network errors on `/`, `/products`, `/book`, `/checkout/cart`, `/login`, `/dashboard` and `/admin`.
- [ ] Take final screenshots for the owner before launch.

### Hiring and employment readiness

- [ ] Create real staff accounts with work emails; assign the lowest role and access level that fits.
- [ ] Write onboarding steps for each staff type: login, bookings, job console, ERP, tech hub and customer communication.
- [ ] Prepare employment agreements, worker classification review, insurance, workers’ compensation and payroll/time-tracking outside the site.
- [ ] Confirm the public contact number, support inbox and escalation path for staff.
- [ ] Run one full test job with a staff member before taking paid customer work.
