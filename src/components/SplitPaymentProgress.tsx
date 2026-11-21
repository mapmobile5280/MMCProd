"use client";

import { CheckCircle2, CreditCard, Loader2, XCircle } from "lucide-react";

interface SplitPaymentProgressProps {
  /** Amount in cents for each card, in charge order. */
  legs: number[];
  /** Index of the card being charged right now. */
  currentIndex: number;
  /** Total already captured across the finished cards, in cents. */
  paidCents: number;
  /** True when the current card could not be charged and can be retried. */
  failed?: boolean;
}

/**
 * Progress for a payment split across several cards. It stays on screen when a
 * card fails so the customer can see what was already paid and retry the rest.
 */
export function SplitPaymentProgress({ legs, currentIndex, paidCents, failed }: SplitPaymentProgressProps) {
  if (legs.length < 2) return null;

  const totalCents = legs.reduce((sum, cents) => sum + cents, 0);
  const current = Math.min(Math.max(currentIndex, 0), legs.length - 1);

  return (
    <div className="p-4 rounded-xl bg-primary/10 border border-primary/20 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9px] font-black uppercase tracking-widest text-primary">
          Card {current + 1} of {legs.length}
        </span>
        <span className="text-[9px] font-black uppercase tracking-widest text-primary/70">
          ${(paidCents / 100).toFixed(2)} of ${(totalCents / 100).toFixed(2)} paid
        </span>
      </div>

      <div className="space-y-1.5">
        {legs.map((cents, index) => {
          const isDone = index < current;
          const isCurrent = index === current;
          return (
            <div
              key={index}
              className={`flex items-center justify-between gap-2 text-[10px] font-black uppercase tracking-wider ${
                isDone ? "text-green-400" : isCurrent ? (failed ? "text-red-400" : "text-primary") : "text-foreground/40"
              }`}
            >
              <span className="flex items-center gap-1.5">
                {isDone ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : isCurrent ? (
                  failed ? <XCircle className="h-3.5 w-3.5" /> : <CreditCard className="h-3.5 w-3.5" />
                ) : (
                  <Loader2 className="h-3.5 w-3.5 opacity-40" />
                )}
                Card {index + 1}
                <span className="font-bold normal-case tracking-normal opacity-80">
                  {isDone
                    ? "paid"
                    : isCurrent
                      ? failed
                        ? "failed - retry this card"
                        : "pay now"
                      : "waiting"}
                </span>
              </span>
              <span>${(cents / 100).toFixed(2)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
