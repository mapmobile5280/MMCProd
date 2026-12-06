"use client";

import { useState } from "react";
import { KeyRound, Loader2, Save } from "lucide-react";
import { staffFetch } from "@/lib/staff-fetch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "sonner";

/**
 * The additive "Terminal PIN & Employee #" card for an existing staff profile.
 * It writes only erp_user_credentials; the profile and its role are untouched.
 */
export default function ErpCredentialDialog({
  user,
}: {
  user: { id: string; full_name?: string | null; email?: string | null; role?: string | null };
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  const [form, setForm] = useState({
    employee_number: "",
    pin: "",
    store_code: "DEN",
    commission_tier: "0",
    erp_role: "SALESPERSON",
    erp_active: true,
  });

  const load = async () => {
    setLoading(true);
    try {
      const response = await staffFetch(`/api/admin/staff/erp-credentials?userId=${user.id}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not read ERP credentials");
      if (body.credential) {
        setForm({
          employee_number: body.credential.employee_number ?? "",
          pin: "",
          store_code: body.credential.store_code ?? "DEN",
          commission_tier: String(body.credential.commission_tier ?? 0),
          erp_role: body.credential.erp_role ?? "SALESPERSON",
          erp_active: body.credential.erp_active !== false,
        });
        setHasPin(Boolean(body.credential.hasPin));
      } else {
        setForm((current) => ({ ...current, employee_number: "", pin: "", erp_active: true }));
        setHasPin(false);
      }
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await staffFetch("/api/admin/staff/erp-credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id, ...form, commission_tier: Number(form.commission_tier || 0) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not save ERP credentials");
      setHasPin(body.credential?.hasPin ?? hasPin);
      setForm((current) => ({ ...current, pin: "" }));
      toast.success(`Terminal credentials saved for ${user.full_name ?? user.email}.`);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void load();
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 border-white/10 text-[9px] font-black uppercase tracking-widest hover:bg-white/5"
        >
          <KeyRound className="h-3 w-3" />
          ERP
        </Button>
      </DialogTrigger>
      <DialogContent className="dark dark-surface max-w-xl border-white/10 bg-[#0a0a0a] text-white">
        <DialogHeader>
          <DialogTitle className="text-xl font-black uppercase italic tracking-tight text-white">
            Terminal PIN &amp; Employee #
          </DialogTitle>
          <DialogDescription className="text-[11px] font-bold uppercase tracking-widest text-foreground/50">
            {user.full_name ?? user.email} · console role {user.role ?? "—"}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 py-8 text-xs font-bold uppercase tracking-widest text-foreground/40">
            <Loader2 className="h-4 w-4 animate-spin" /> Reading credential…
          </div>
        ) : (
          <form onSubmit={save} className="mt-2 space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
                  Employee Number
                </Label>
                <Input
                  value={form.employee_number}
                  onChange={(event) =>
                    setForm({ ...form, employee_number: event.target.value.replace(/\D/g, "").slice(0, 12) })
                  }
                  inputMode="numeric"
                  placeholder="1042"
                  className="h-11 border-white/10 bg-white/5 font-mono font-bold tabular-nums"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-foreground/40">PIN</Label>
                <Input
                  value={form.pin}
                  onChange={(event) => setForm({ ...form, pin: event.target.value.replace(/\D/g, "").slice(0, 12) })}
                  inputMode="numeric"
                  type="password"
                  placeholder={hasPin ? "Leave blank to keep current PIN" : "Set a numeric PIN"}
                  className="h-11 border-white/10 bg-white/5 font-mono font-bold tabular-nums"
                />
                {hasPin ? (
                  <Badge variant="outline" className="border-emerald-500/20 bg-emerald-500/10 text-[9px] font-black uppercase tracking-widest text-emerald-300">
                    PIN set
                  </Badge>
                ) : null}
              </div>
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Store Code</Label>
                <select
                  value={form.store_code}
                  onChange={(event) => setForm({ ...form, store_code: event.target.value })}
                  className="h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 text-sm font-bold text-white focus:border-primary/50 focus:outline-none"
                >
                  {["DEN", "LKW", "AUR", "WST"].map((store) => (
                    <option key={store} value={store} className="bg-[#0a0a0a]">
                      {store}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
                  Commission Tier (%)
                </Label>
                <Input
                  value={form.commission_tier}
                  onChange={(event) => setForm({ ...form, commission_tier: event.target.value })}
                  inputMode="decimal"
                  className="h-11 border-white/10 bg-white/5 font-mono font-bold tabular-nums"
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-foreground/40">ERP Role</Label>
                <select
                  value={form.erp_role}
                  onChange={(event) => setForm({ ...form, erp_role: event.target.value })}
                  className="h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 text-sm font-bold text-white focus:border-primary/50 focus:outline-none"
                >
                  {[
                    ["SALESPERSON", "Salesperson"],
                    ["INSTALLER", "Installer"],
                    ["INVENTORY_CLERK", "Inventory Clerk"],
                    ["BOOKKEEPER", "Bookkeeper"],
                    ["MANAGER", "Manager"],
                    ["ADMIN", "Administrator"],
                  ].map(([value, label]) => (
                    <option key={value} value={value} className="bg-[#0a0a0a]">
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3">
              <input
                type="checkbox"
                checked={form.erp_active}
                onChange={(event) => setForm({ ...form, erp_active: event.target.checked })}
                className="h-4 w-4 accent-[#50ceeb]"
              />
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/60">
                ERP access enabled
              </span>
            </label>

            <div className="flex justify-end gap-3 border-t border-white/5 pt-4">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} className="text-[10px] font-black uppercase tracking-widest">
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="blue-gradient h-10 gap-2 px-5 text-[10px] font-black uppercase tracking-widest text-white"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save credentials
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
