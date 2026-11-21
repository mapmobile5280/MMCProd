"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

export function PrintButton({ label = "Print receipt" }: { label?: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => window.print()}
      className="w-full border-white/10 h-11 font-black uppercase tracking-widest text-[10px]"
    >
      <Printer className="mr-2 h-4 w-4" />
      {label}
    </Button>
  );
}
