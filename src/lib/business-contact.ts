/**
 * Single source of truth for MAPmobile's contact details.
 *
 * The site, the assistant and the customer emails all read these values, so a
 * phone number, address or inbox can only be changed in one place.
 */

/** The one stored number: +1 720 663 9243, digits only. */
const PHONE_E164 = "17206639243";
const NATIONAL_NUMBER = PHONE_E164.slice(1);

/** Display and dial forms are both derived, so they cannot disagree. */
export const BUSINESS_PHONE_DISPLAY = `(${NATIONAL_NUMBER.slice(0, 3)}) ${NATIONAL_NUMBER.slice(3, 6)}-${NATIONAL_NUMBER.slice(6)}`;
export const BUSINESS_PHONE_TEL = `tel:+${PHONE_E164}`;

export const BUSINESS_ADDRESS = {
  street: "1801 California St",
  city: "Denver",
  state: "CO",
  zip: "80202",
} as const;

/** One-line form, for UI text, metadata and email bodies. */
export const BUSINESS_ADDRESS_LINE = `${BUSINESS_ADDRESS.street}, ${BUSINESS_ADDRESS.city}, ${BUSINESS_ADDRESS.state} ${BUSINESS_ADDRESS.zip}`;

/** Inboxes, one per audience. */
export const INSTALL_EMAIL = "install@MAPmobileco.com";
export const SUPPORT_EMAIL = "support@MAPmobile.com";
export const LEGAL_EMAIL = "legal@MAPmobile.com";
export const PRIVACY_EMAIL = "privacy@MAPmobile.com";
