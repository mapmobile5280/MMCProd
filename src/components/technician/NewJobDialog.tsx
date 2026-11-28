"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { staffFetch } from "@/lib/staff-fetch";
import {
  Car,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Loader2,
  MapPin,
  Plus,
  User,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";

interface ServiceOption {
  id: string;
  name: string;
  price: number;
  estimatedMinutes: number | null;
  category: string | null;
}

interface TechOption {
  id: string;
  name: string;
  mapId: string;
  role: string;
}

interface FieldError {
  field: string;
  message: string;
}

interface NewJobDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (bookingId: string) => void;
}

const EMPTY = {
  customerLegalName: "",
  customerPreferredName: "",
  customerPhone: "",
  customerEmail: "",
  serviceId: "",
  customServiceName: "",
  customServicePrice: "",
  vehicleYear: "",
  vehicleMake: "",
  vehicleModel: "",
  vehicleType: "",
  street: "",
  city: "",
  state: "CO",
  zipCode: "",
  latitude: "",
  longitude: "",
  date: "",
  time: "09:00 AM",
  durationMinutes: "",
  totalAmount: "",
  paidAmount: "",
  paymentStatus: "",
  paymentMethod: "arrival",
  assignmentMode: "auto",
  techId: "",
  notes: "",
};

const PAYMENT_METHODS = [
  { value: "arrival", label: "Collect on arrival" },
  { value: "card", label: "Card" },
  { value: "cash", label: "Cash" },
  { value: "check", label: "Check" },
  { value: "invoice", label: "Invoice" },
];

const ASSIGNMENT_MODES = [
  { value: "auto", label: "Auto-dispatch (board + 24h sweep)" },
  { value: "tech", label: "Assign to a technician now" },
  { value: "unassigned", label: "Leave unassigned on the board" },
];

function Section({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-center gap-2">
        <span className="text-primary">{icon}</span>
        <h3 className="text-[11px] font-black uppercase tracking-widest text-white">
          {title}
        </h3>
      </div>
      {children}
    </section>
  );
}

function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={htmlFor} className="text-[9px] font-black uppercase tracking-widest text-white/50">
        {label}
      </Label>
      {children}
      {hint && !error ? (
        <p className="text-[9px] uppercase tracking-widest text-white/30">{hint}</p>
      ) : null}
      {error ? (
        <p className="text-[9px] font-bold uppercase tracking-widest text-red-400">{error}</p>
      ) : null}
    </div>
  );
}

const inputClass =
  "h-11 rounded-xl border-white/10 bg-black/40 text-white placeholder:text-white/25";

export function NewJobDialog({ open, onOpenChange, onCreated }: NewJobDialogProps) {
  const [form, setForm] = useState({ ...EMPTY });
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [techs, setTechs] = useState<TechOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [customService, setCustomService] = useState(false);

  const set = (key: keyof typeof EMPTY) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingOptions(true);

    staffFetch("/api/tech/jobs", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("Could not load options"))))
      .then((data) => {
        if (cancelled) return;
        setServices(data.services ?? []);
        setTechs(data.technicians ?? []);
      })
      .catch(() => {
        if (!cancelled) toast.error("Could not load services and technicians");
      })
      .finally(() => {
        if (!cancelled) setLoadingOptions(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  const selectedService = useMemo(
    () => services.find((service) => service.id === form.serviceId) ?? null,
    [services, form.serviceId]
  );

  // Pick up the catalogue price and duration when a service is chosen.
  useEffect(() => {
    if (!selectedService) return;
    setForm((current) => ({
      ...current,
      totalAmount:
        current.totalAmount && Number(current.totalAmount) > 0
          ? current.totalAmount
          : String(selectedService.price.toFixed(2)),
      durationMinutes:
        current.durationMinutes || !selectedService.estimatedMinutes
          ? current.durationMinutes
          : String(selectedService.estimatedMinutes),
    }));
  }, [selectedService]);

  const reset = () => {
    setForm({ ...EMPTY });
    setFieldErrors({});
    setCustomService(false);
  };

  const submit = async () => {
    setSubmitting(true);
    setFieldErrors({});

    const payload = customService
      ? { ...form, serviceId: "", paidAmount: form.paidAmount || "0" }
      : { ...form, paidAmount: form.paidAmount || "0" };

    try {
      const res = await staffFetch("/api/tech/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        const map: Record<string, string> = {};
        for (const issue of (data.fieldErrors as FieldError[] | undefined) ?? []) {
          map[issue.field] = issue.message;
        }
        setFieldErrors(map);
        toast.error(data.error || "Could not create the job");
        return;
      }

      toast.success(data.message || "Job created");
      onCreated?.(data.booking?.id);
      reset();
      onOpenChange(false);
    } catch {
      toast.error("Could not reach the server");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) reset(); onOpenChange(next); }}>
      <DialogContent
        style={{ color: "#ffffff" }}
        className="dark-surface max-h-[92vh] max-w-2xl overflow-y-auto rounded-[2rem] border-white/10 bg-[#0a0a0a] p-6 text-white"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl font-black uppercase italic tracking-tighter">
            <Plus className="h-5 w-5 text-primary" />
            New job
          </DialogTitle>
          <DialogDescription className="text-[10px] font-black uppercase tracking-widest text-white/40">
            Creates a confirmed job on the deployment board
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <Section icon={<User className="h-4 w-4" />} title="Customer">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Legal name *" htmlFor="legalName" error={fieldErrors.customerLegalName}>
                <Input id="legalName" className={inputClass} value={form.customerLegalName} onChange={set("customerLegalName")} placeholder="Dana Whitfield" />
              </Field>
              <Field label="Preferred name">
                <Input className={inputClass} value={form.customerPreferredName} onChange={set("customerPreferredName")} placeholder="Dana" />
              </Field>
              <Field label="Phone">
                <Input className={inputClass} value={form.customerPhone} onChange={set("customerPhone")} placeholder="303-555-0101" />
              </Field>
              <Field label="Email" error={fieldErrors.customerEmail}>
                <Input className={inputClass} value={form.customerEmail} onChange={set("customerEmail")} placeholder="dana@example.com" />
              </Field>
            </div>
          </Section>

          <Section icon={<Wrench className="h-4 w-4" />} title="Job">
            <div className="flex gap-2">
              <Button
                type="button"
                variant={customService ? "outline" : "default"}
                onClick={() => setCustomService(false)}
                className="h-9 flex-1 rounded-xl text-[10px] font-black uppercase tracking-widest"
              >
                Catalogue
              </Button>
              <Button
                type="button"
                variant={customService ? "default" : "outline"}
                onClick={() => setCustomService(true)}
                className="h-9 flex-1 rounded-xl text-[10px] font-black uppercase tracking-widest"
              >
                Custom
              </Button>
            </div>

            {customService ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Service name *" error={fieldErrors.serviceId}>
                  <Input className={inputClass} value={form.customServiceName} onChange={set("customServiceName")} placeholder="Warranty re-visit" />
                </Field>
                <Field label="Price *" error={fieldErrors.customServicePrice}>
                  <Input className={inputClass} type="number" inputMode="decimal" value={form.customServicePrice} onChange={set("customServicePrice")} placeholder="75.00" />
                </Field>
              </div>
            ) : (
              <Field label="Catalogue service *" error={fieldErrors.serviceId}>
                <select
                  className={`${inputClass} w-full px-3 text-sm`}
                  value={form.serviceId}
                  onChange={set("serviceId")}
                  disabled={loadingOptions}
                >
                  <option value="">{loadingOptions ? "Loading services…" : "Select a service"}</option>
                  {services.map((service) => (
                    <option key={service.id} value={service.id}>
                      {service.name} — ${service.price.toFixed(2)}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            <Field label="Work notes" hint="Visible to the technician only">
              <Textarea
                className="min-h-20 rounded-xl border-white/10 bg-black/40 text-white placeholder:text-white/25"
                value={form.notes}
                onChange={set("notes")}
                placeholder="Gate code, parking, anything the tech should know"
              />
            </Field>
          </Section>

          <Section icon={<CalendarClock className="h-4 w-4" />} title="Schedule">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Date *" error={fieldErrors.date}>
                <Input className={inputClass} type="date" value={form.date} onChange={set("date")} />
              </Field>
              <Field label="Start time *" error={fieldErrors.time} hint="e.g. 09:00 AM">
                <Input className={inputClass} value={form.time} onChange={set("time")} placeholder="09:00 AM" />
              </Field>
              <Field label="Duration (min)" hint={selectedService?.estimatedMinutes ? `Catalogue: ${selectedService.estimatedMinutes}` : "Defaults to 120"}>
                <Input className={inputClass} type="number" inputMode="numeric" value={form.durationMinutes} onChange={set("durationMinutes")} placeholder="120" />
              </Field>
            </div>
          </Section>

          <Section icon={<MapPin className="h-4 w-4" />} title="Service address">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Street *" error={fieldErrors.street}>
                <Input className={inputClass} value={form.street} onChange={set("street")} placeholder="1600 Broadway" />
              </Field>
              <Field label="City *" error={fieldErrors.city}>
                <Input className={inputClass} value={form.city} onChange={set("city")} placeholder="Denver" />
              </Field>
              <Field label="State *" error={fieldErrors.state}>
                <Input className={inputClass} value={form.state} onChange={set("state")} placeholder="CO" />
              </Field>
              <Field label="ZIP">
                <Input className={inputClass} value={form.zipCode} onChange={set("zipCode")} placeholder="80202" />
              </Field>
              <Field label="Latitude" hint="Optional — enables distance ranking">
                <Input className={inputClass} value={form.latitude} onChange={set("latitude")} placeholder="39.7410" />
              </Field>
              <Field label="Longitude">
                <Input className={inputClass} value={form.longitude} onChange={set("longitude")} placeholder="-104.9875" />
              </Field>
            </div>
          </Section>

          <Section icon={<Car className="h-4 w-4" />} title="Vehicle">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Year">
                <Input className={inputClass} value={form.vehicleYear} onChange={set("vehicleYear")} placeholder="2020" />
              </Field>
              <Field label="Make">
                <Input className={inputClass} value={form.vehicleMake} onChange={set("vehicleMake")} placeholder="Toyota" />
              </Field>
              <Field label="Model">
                <Input className={inputClass} value={form.vehicleModel} onChange={set("vehicleModel")} placeholder="Tacoma" />
              </Field>
              <Field label="Type">
                <Input className={inputClass} value={form.vehicleType} onChange={set("vehicleType")} placeholder="Truck" />
              </Field>
            </div>
          </Section>

          <Section icon={<CreditCard className="h-4 w-4" />} title="Payment">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Total *" error={fieldErrors.totalAmount}>
                <Input className={inputClass} type="number" inputMode="decimal" value={form.totalAmount} onChange={set("totalAmount")} placeholder="324.88" />
              </Field>
              <Field label="Paid now" error={fieldErrors.paidAmount}>
                <Input className={inputClass} type="number" inputMode="decimal" value={form.paidAmount} onChange={set("paidAmount")} placeholder="0.00" />
              </Field>
              <Field label="Status" hint="Derived when left on auto">
                <select className={`${inputClass} w-full px-3 text-sm`} value={form.paymentStatus} onChange={set("paymentStatus")}>
                  <option value="">Auto</option>
                  <option value="paid">Paid</option>
                  <option value="partial">Partial</option>
                  <option value="unpaid">Unpaid</option>
                </select>
              </Field>
              <Field label="Method">
                <select className={`${inputClass} w-full px-3 text-sm`} value={form.paymentMethod} onChange={set("paymentMethod")}>
                  {PAYMENT_METHODS.map((method) => (
                    <option key={method.value} value={method.value}>
                      {method.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </Section>

          <Section icon={<CheckCircle2 className="h-4 w-4" />} title="Assignment">
            <Field label="Who takes it">
              <select className={`${inputClass} w-full px-3 text-sm`} value={form.assignmentMode} onChange={set("assignmentMode")}>
                {ASSIGNMENT_MODES.map((mode) => (
                  <option key={mode.value} value={mode.value}>
                    {mode.label}
                  </option>
                ))}
              </select>
            </Field>
            {form.assignmentMode === "tech" ? (
              <Field label="Technician *" error={fieldErrors.techId}>
                <select className={`${inputClass} w-full px-3 text-sm`} value={form.techId} onChange={set("techId")}>
                  <option value="">Select a technician</option>
                  {techs.map((tech) => (
                    <option key={tech.id} value={tech.id}>
                      {tech.name} {tech.mapId ? `· ${tech.mapId}` : ""}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </Section>

          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => { reset(); onOpenChange(false); }}
              className="h-11 rounded-xl border-white/10 text-[10px] font-black uppercase tracking-widest"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={submit}
              disabled={submitting}
              className="h-11 rounded-xl bg-primary text-[10px] font-black uppercase tracking-widest text-primary-foreground hover:bg-primary/90"
            >
              {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
              Create job
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
