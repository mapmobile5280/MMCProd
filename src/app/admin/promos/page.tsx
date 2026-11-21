"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, TicketPercent, Power, Search } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";

type Promo = {
  id: string;
  code: string;
  kind: "percent" | "fixed";
  value: number;
  min_subtotal: number;
  starts_at: string;
  ends_at: string | null;
  max_redemptions: number | null;
  per_customer_limit: number;
  active: boolean;
  source: string;
  email: string | null;
  note: string | null;
  redemptions: number;
  discountGiven: number;
};

async function authHeader() {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return (session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) as Record<string, string>;
}

const emptyForm = {
  code: "",
  kind: "percent" as "percent" | "fixed",
  value: "10",
  minSubtotal: "",
  maxRedemptions: "",
  perCustomerLimit: "1",
  endsAt: "",
  email: "",
  note: "",
};

export default function PromosPage() {
  const [promos, setPromos] = useState<Promo[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/admin/promos", { headers: await authHeader() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(data.error || "Could not load promo codes");
    else setPromos(data.promos || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/promos", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not create the code");
        return;
      }
      toast.success(`${data.promo.code} is live`);
      setForm(emptyForm);
      setShowForm(false);
      void load();
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (promo: Promo) => {
    const res = await fetch("/api/admin/promos", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(await authHeader()) },
      body: JSON.stringify({ id: promo.id, active: !promo.active }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error || "Could not update the code");
      return;
    }
    setPromos((current) =>
      current.map((row) => (row.id === promo.id ? { ...row, active: !promo.active } : row))
    );
    toast.success(promo.active ? "Code paused" : "Code reactivated");
  };

  const filtered = promos.filter((promo) =>
    `${promo.code} ${promo.email || ""} ${promo.note || ""}`.toLowerCase().includes(search.toLowerCase())
  );

  const terms = (promo: Promo) =>
    promo.kind === "percent"
      ? `${promo.value}% off products`
      : `$${promo.value.toFixed(2)} off products`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary">
            <TicketPercent className="h-3.5 w-3.5" /> Marketing
          </p>
          <h1 className="mt-1 text-3xl font-black uppercase italic tracking-tight">Promo codes</h1>
          <p className="text-sm text-foreground/50">
            Percent or fixed discounts on the product subtotal. Shipping, tax and installation are never discounted.
          </p>
        </div>
        <Button onClick={() => setShowForm((open) => !open)} className="blue-gradient border-none text-xs font-black uppercase tracking-widest">
          <Plus className="mr-2 h-4 w-4" /> New code
        </Button>
      </div>

      {showForm && (
        <Card className="glass-card border-white/10">
          <CardContent className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
            <label className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/50">Code</span>
              <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="SUMMER25" className="h-11 bg-white/5 font-bold uppercase" />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/50">Type</span>
              <select
                value={form.kind}
                onChange={(e) => setForm({ ...form, kind: e.target.value as "percent" | "fixed" })}
                className="h-11 w-full rounded-md border border-white/10 bg-white/5 px-3 text-sm font-bold"
              >
                <option value="percent">Percent off</option>
                <option value="fixed">Dollar amount off</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/50">Value</span>
              <Input type="number" min="0" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} className="h-11 bg-white/5 font-bold" />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/50">Minimum subtotal</span>
              <Input type="number" min="0" value={form.minSubtotal} onChange={(e) => setForm({ ...form, minSubtotal: e.target.value })} placeholder="0" className="h-11 bg-white/5 font-bold" />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/50">Total uses</span>
              <Input type="number" min="1" value={form.maxRedemptions} onChange={(e) => setForm({ ...form, maxRedemptions: e.target.value })} placeholder="Unlimited" className="h-11 bg-white/5 font-bold" />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/50">Uses per customer</span>
              <Input type="number" min="1" value={form.perCustomerLimit} onChange={(e) => setForm({ ...form, perCustomerLimit: e.target.value })} className="h-11 bg-white/5 font-bold" />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/50">Expires</span>
              <Input type="date" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} className="h-11 bg-white/5 font-bold" />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/50">Limit to email (optional)</span>
              <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="customer@example.com" className="h-11 bg-white/5 font-bold" />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/50">Note</span>
              <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Spring campaign" className="h-11 bg-white/5 font-bold" />
            </label>
            <div className="flex items-end">
              <Button onClick={() => void create()} disabled={saving || form.code.trim().length < 4} className="blue-gradient h-11 w-full border-none text-xs font-black uppercase tracking-widest">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create code"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/30" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search codes" className="h-11 bg-white/5 pl-9 font-bold" />
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>
      ) : (
        <Card className="glass-card overflow-hidden border-white/10">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-white/10 text-[10px] font-black uppercase tracking-widest text-foreground/40">
                <tr>
                  <th className="p-4">Code</th>
                  <th className="p-4">Terms</th>
                  <th className="p-4">Window</th>
                  <th className="p-4">Used</th>
                  <th className="p-4">Given</th>
                  <th className="p-4">Status</th>
                  <th className="p-4" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((promo) => (
                  <tr key={promo.id} className="border-b border-white/5 last:border-0">
                    <td className="p-4">
                      <p className="font-black tracking-wide">{promo.code}</p>
                      <p className="text-[10px] uppercase tracking-widest text-foreground/40">
                        {promo.source}
                        {promo.email ? ` · ${promo.email}` : ""}
                      </p>
                    </td>
                    <td className="p-4 text-xs font-bold">
                      {terms(promo)}
                      {promo.min_subtotal > 0 && (
                        <span className="block text-[10px] text-foreground/40">min ${promo.min_subtotal.toFixed(2)}</span>
                      )}
                    </td>
                    <td className="p-4 text-xs text-foreground/60">
                      {promo.ends_at ? `Until ${new Date(promo.ends_at).toLocaleDateString()}` : "No end date"}
                      <span className="block text-[10px] text-foreground/40">{promo.per_customer_limit} per customer</span>
                    </td>
                    <td className="p-4 text-xs font-bold">
                      {promo.redemptions}
                      {promo.max_redemptions ? ` / ${promo.max_redemptions}` : ""}
                    </td>
                    <td className="p-4 text-xs font-bold text-primary">${promo.discountGiven.toFixed(2)}</td>
                    <td className="p-4">
                      <span className={`rounded-full px-2 py-1 text-[9px] font-black uppercase tracking-widest ${promo.active ? "bg-green-500/10 text-green-400" : "bg-white/5 text-foreground/40"}`}>
                        {promo.active ? "Active" : "Paused"}
                      </span>
                    </td>
                    <td className="p-4 text-right">
                      <Button variant="outline" size="sm" onClick={() => void toggle(promo)} className="border-white/10 text-[10px] font-black uppercase tracking-widest">
                        <Power className="mr-1.5 h-3.5 w-3.5" /> {promo.active ? "Pause" : "Activate"}
                      </Button>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr><td colSpan={7} className="p-10 text-center text-xs uppercase tracking-widest text-foreground/40">No codes yet</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
