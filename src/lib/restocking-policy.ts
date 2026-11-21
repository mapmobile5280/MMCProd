/**
 * Restocking-fee policy shared by the checkout and the server.
 *
 * The customer must affirmatively opt in to saving a card for this specific
 * fee. Keep the version tied to the wording so an old consent can be audited
 * if the policy changes.
 */
export const RESTOCKING_FEE = 20;

export const CARD_ON_FILE_POLICY_VERSION = "2026-11-18";

export const CARD_ON_FILE_CONSENT_TEXT =
  "I authorize MAPmobile to save this payment method and charge a one-time $20.00 restocking fee if I cancel within 24 hours of my installation appointment. This authorization is limited to that fee and no other charges.";
