"use client";

import { useEffect, use } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

/**
 * Arbitrary instalment splitting is no longer offered. Payment is either made
 * in full, with a 30% down payment when scheduling, or on arrival. Any balance
 * is settled in one payment on the booking checkout, so old links land there.
 */
export default function LegacySplitPaymentPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  const { bookingId } = use(params);
  const router = useRouter();

  useEffect(() => {
    router.replace(`/checkout/${bookingId}`);
  }, [bookingId, router]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4">
      <Loader2 className="h-10 w-10 animate-spin text-primary" />
      <p className="text-sm font-bold uppercase tracking-widest text-foreground/50">
        Loading your balance
      </p>
    </div>
  );
}
