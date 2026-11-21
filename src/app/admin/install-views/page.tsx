"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ImageIcon, Loader2, Search } from "lucide-react";
import { supabase } from "@/lib/supabase";
import InstallViewEditor from "@/components/admin/InstallViewEditor";
import { readInstallView, type InstallView } from "@/lib/install-view";

type CompletedJob = {
  id: string;
  status: string;
  install_type: string | null;
  service_address: string | null;
  vehicle_year: number | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  technician_notes: string | null;
  created_at: string;
  metadata: unknown;
};

function jobTitle(job: CompletedJob) {
  const vehicle = [job.vehicle_year, job.vehicle_make, job.vehicle_model]
    .filter(Boolean)
    .join(" ");
  return vehicle || job.install_type || "Completed job";
}

function jobCity(job: CompletedJob) {
  if (!job.service_address) return "—";
  const parts = job.service_address.split(",");
  return parts.length >= 2 ? parts[parts.length - 2].trim() : job.service_address;
}

function patchMetadata(metadata: unknown, view: InstallView) {
  const base =
    metadata && typeof metadata === "object"
      ? { ...(metadata as Record<string, unknown>) }
      : {};
  const notes = view.notes?.trim();
  base.install_view = {
    ...(notes ? { notes } : {}),
    photos: view.photos,
  };
  return base;
}

/**
 * Minimal list of completed jobs for adding install photos and installer notes.
 * Saved cards appear in the job card on the map's service network.
 */
export default function AdminInstallViewsPage() {
  const [jobs, setJobs] = useState<CompletedJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const { data, error: loadError } = await supabase
        .from("bookings")
        .select(
          "id, status, install_type, service_address, vehicle_year, vehicle_make, vehicle_model, technician_notes, created_at, metadata"
        )
        .in("status", ["completed", "installed"])
        .order("created_at", { ascending: false })
        .limit(600);

      if (cancelled) return;
      if (loadError) setError(loadError.message);
      else setJobs((data ?? []) as CompletedJob[]);
      setLoading(false);
    }

    load().catch((loadError) => {
      if (!cancelled) {
        setError(loadError instanceof Error ? loadError.message : "Could not load jobs");
        setLoading(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return jobs;
    return jobs.filter((job) =>
      [jobTitle(job), job.install_type, job.service_address, jobCity(job)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [jobs, search]);

  const withPhotos = jobs.filter((job) => readInstallView(job).photos.length > 0).length;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black uppercase italic tracking-tight">Install Views</h2>
          <p className="mt-1 text-sm font-medium text-foreground/50">
            Add photos and installer notes to completed jobs. Saved cards show on the map.
          </p>
        </div>
        <div className="text-[10px] font-black uppercase tracking-[0.2em] text-foreground/40">
          {withPhotos} / {jobs.length} cards with photos
        </div>
      </div>

      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/30" />
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search vehicle, service or city…"
          className="h-11 w-full rounded-xl border border-white/10 bg-white/[0.03] pl-10 pr-4 text-sm font-medium text-white/80 placeholder:text-white/20 outline-none focus:border-primary/40"
        />
      </div>

      {error && (
        <p className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-xs font-bold text-red-300">
          {error}
        </p>
      )}

      <div className="overflow-hidden rounded-2xl border border-white/10">
        {loading ? (
          <div className="flex items-center justify-center gap-3 py-16 text-[10px] font-black uppercase tracking-[0.2em] text-foreground/40">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading completed jobs
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center text-[10px] font-black uppercase tracking-[0.3em] text-foreground/30">
            No matching jobs
          </div>
        ) : (
          <ul className="divide-y divide-white/5">
            {filtered.map((job) => {
              const view = readInstallView(job);
              const isOpen = openId === job.id;
              return (
                <li key={job.id} className="bg-white/[0.01]">
                  <button
                    type="button"
                    onClick={() => setOpenId(isOpen ? null : job.id)}
                    className="flex w-full items-center gap-4 px-4 py-3.5 text-left transition-colors hover:bg-white/[0.03]"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-foreground/40">
                      <ImageIcon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-white/90">
                        {jobTitle(job)}
                      </span>
                      <span className="mt-0.5 block truncate text-[10px] font-bold uppercase tracking-[0.15em] text-foreground/40">
                        {jobCity(job)} · {job.install_type ?? "Installation"} ·{" "}
                        {new Date(job.created_at).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </span>
                    </span>
                    <span className="shrink-0 text-[10px] font-black uppercase tracking-[0.15em] text-foreground/40">
                      {view.photos.length} photo{view.photos.length === 1 ? "" : "s"}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-foreground/30 transition-transform ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {isOpen && (
                    <div className="border-t border-white/5 bg-black/20 px-4 py-5">
                      <InstallViewEditor
                        bookingId={job.id}
                        initialView={view}
                        onSaved={(saved) => {
                          setJobs((current) =>
                            current.map((entry) =>
                              entry.id === job.id
                                ? { ...entry, metadata: patchMetadata(entry.metadata, saved) }
                                : entry
                            )
                          );
                          setOpenId(null);
                        }}
                        onCancel={() => setOpenId(null)}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-foreground/30">
        Showing {filtered.length} of {jobs.length} completed jobs
      </p>
    </div>
  );
}
