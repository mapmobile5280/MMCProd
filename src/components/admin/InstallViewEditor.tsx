"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Loader2, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import type { InstallView } from "@/lib/install-view";

interface InstallViewEditorProps {
  bookingId: string;
  initialView: InstallView;
  onSaved: (view: InstallView) => void;
  onCancel?: () => void;
}

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { authorization: `Bearer ${token}` } : {};
}

/**
 * Minimal, list-style editor for one job's card: installer note plus the photo
 * set (add, remove, reorder). Used by the admin utility and, for admins, from
 * the map's detail card.
 */
export default function InstallViewEditor({
  bookingId,
  initialView,
  onSaved,
  onCancel,
}: InstallViewEditorProps) {
  const [notes, setNotes] = useState(initialView.notes ?? "");
  const [photos, setPhotos] = useState<string[]>(initialView.photos);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const move = (from: number, to: number) => {
    setPhotos((current) => {
      if (to < 0 || to >= current.length) return current;
      const next = [...current];
      const [photo] = next.splice(from, 1);
      next.splice(to, 0, photo);
      return next;
    });
  };

  const upload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("bookingId", bookingId);
      form.append("file", file);

      const response = await fetch("/api/admin/install-view/upload", {
        method: "POST",
        headers: await authHeaders(),
        body: form,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error ?? "Upload failed");

      const view = payload.installView as InstallView;
      setPhotos(view.photos);
      setNotes(view.notes ?? notes);
    } catch (uploadError) {
      setError(
        uploadError instanceof Error ? uploadError.message : "Upload failed"
      );
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/install-view", {
        method: "POST",
        headers: {
          ...(await authHeaders()),
          "content-type": "application/json",
        },
        body: JSON.stringify({ bookingId, notes, photos }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error ?? "Could not save card");
      onSaved(payload.installView as InstallView);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save card");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 text-white">
      <div className="space-y-2">
        <label className="text-[10px] font-black uppercase tracking-[0.2em] text-[#50ceeb]/50">
          Installer note
        </label>
        <textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={3}
          maxLength={1200}
          placeholder="What was installed, how it was tuned, anything the next tech should know."
          className="w-full resize-none rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-white/80 placeholder:text-white/20 outline-none focus:border-[#50ceeb]/40"
        />
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-black uppercase tracking-[0.2em] text-[#50ceeb]/50">
            Install photos ({photos.length})
          </span>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) upload(file);
            }}
          />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-white/60 transition-colors hover:border-[#50ceeb]/40 hover:text-white disabled:opacity-40"
          >
            {uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ImagePlus className="h-3.5 w-3.5" />
            )}
            {uploading ? "Uploading" : "Add photo"}
          </button>
        </div>

        <ul className="divide-y divide-white/5 overflow-hidden rounded-xl border border-white/10">
          {photos.length === 0 && (
            <li className="px-4 py-6 text-center text-[11px] font-bold uppercase tracking-[0.2em] text-white/20">
              No photos yet
            </li>
          )}
          {photos.map((photo, index) => (
            <li key={photo} className="flex items-center gap-3 bg-white/[0.02] px-3 py-2.5">
              <img
                src={photo}
                alt={`Install photo ${index + 1}`}
                className="h-11 w-16 shrink-0 rounded-md object-cover"
              />
              <span className="flex-1 truncate text-[11px] font-bold uppercase tracking-widest text-white/40">
                Photo {index + 1}
                {index === 0 ? " · cover" : ""}
              </span>
              <button
                type="button"
                onClick={() => move(index, index - 1)}
                disabled={index === 0}
                title="Move up"
                className="rounded-md p-1.5 text-white/40 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-20"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => move(index, index + 1)}
                disabled={index === photos.length - 1}
                title="Move down"
                className="rounded-md p-1.5 text-white/40 transition-colors hover:bg-white/5 hover:text-white disabled:opacity-20"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPhotos((current) => current.filter((_, i) => i !== index))}
                title="Remove photo"
                className="rounded-md p-1.5 text-white/40 transition-colors hover:bg-red-500/10 hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </div>

      {error && (
        <p className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-[11px] font-bold text-red-300">
          {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-[10px] font-black uppercase tracking-widest text-white/40 transition-colors hover:text-white"
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          onClick={save}
          disabled={saving || uploading}
          className="inline-flex items-center gap-2 rounded-lg bg-[#50ceeb] px-5 py-2 text-[10px] font-black uppercase tracking-widest text-black transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save card
        </button>
      </div>
    </div>
  );
}
