import {
  BUSINESS_ADDRESS_LINE,
  BUSINESS_PHONE_DISPLAY,
  BUSINESS_PHONE_TEL,
} from "@/lib/business-contact";

/**
 * The contact block shared by the terms, privacy and refund pages: their inbox,
 * plus the phone number and address from the shared business constants.
 */
export function ContactFooter({ email }: { email: string }) {
  return (
    <>
      <div className="flex justify-center gap-4">
        <a href={`mailto:${email}`} className="text-primary font-black uppercase italic hover:underline">
          {email}
        </a>
      </div>
      <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/50">
        <a href={BUSINESS_PHONE_TEL} className="transition-colors hover:text-primary">
          {BUSINESS_PHONE_DISPLAY}
        </a>
        <span className="mx-2 text-foreground/25">·</span>
        {BUSINESS_ADDRESS_LINE}
      </p>
    </>
  );
}
