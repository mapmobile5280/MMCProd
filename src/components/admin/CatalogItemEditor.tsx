"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type CatalogKind = "product" | "service";

const VEHICLE_CATEGORIES = ["Car", "Marine", "Truck"];

const SUB_CATEGORIES = [
  "HEAD_UNIT",
  "AMPLIFIER",
  "SUBWOOFER",
  "SPEAKERS",
  "SECURITY",
  "REMOTE_START",
  "LIGHTING",
  "CUSTOM",
];

const SERVICE_CATEGORIES = [
  "Audio_Installation",
  "Security_Installation",
  "Remote_Start",
  "Lighting",
  "Custom",
];

const fieldClass =
  "h-11 w-full rounded-xl border border-foreground/15 bg-background px-3 text-sm font-medium outline-none focus:border-primary";
const labelClass =
  "mb-1.5 block text-[10px] font-black uppercase tracking-widest text-foreground/50";

interface CatalogItemEditorProps {
  kind: CatalogKind;
  item: any | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

/**
 * Inline editor for catalog rows. The same dialog edits a product or an
 * installation package from whichever page the admin is looking at, so a row
 * can be opened, re-imaged and saved without leaving the catalog.
 */
export function CatalogItemEditor({
  kind,
  item,
  open,
  onOpenChange,
  onSaved,
}: CatalogItemEditorProps) {
  const isProduct = kind === "product";
  const table = isProduct ? "products" : "services";
  const bucket = isProduct ? "products" : "services";

  const [form, setForm] = useState({
    name: "",
    description: "",
    price: "",
    stock: "0",
    brand: "",
    category: isProduct ? "Car" : "Audio_Installation",
    subCategory: "HEAD_UNIT",
    estimatedTime: "60",
    imageUrl: "",
    active: true,
  });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!open) return;

    if (item) {
      setForm({
        name: item.name ?? "",
        description: item.description ?? "",
        price: String(isProduct ? item.price ?? "" : item.base_price ?? ""),
        stock: String(item.stock_quantity ?? 0),
        brand: item.brand ?? "",
        category:
          item.category ?? (isProduct ? "Car" : "Audio_Installation"),
        subCategory: item.sub_category ?? "HEAD_UNIT",
        estimatedTime: String(item.estimated_time ?? 60),
        imageUrl: item.image_url ?? "",
        active: item.active ?? true,
      });
    } else {
      setForm({
        name: "",
        description: "",
        price: "",
        stock: "0",
        brand: "",
        category: isProduct ? "Car" : "Audio_Installation",
        subCategory: "HEAD_UNIT",
        estimatedTime: "60",
        imageUrl: "",
        active: true,
      });
    }
  }, [open, item, isProduct]);

  async function handleUpload(file: File | null) {
    if (!file) return;

    try {
      setUploading(true);
      const ext = file.name.split(".").pop() || "jpg";
      const path = `${isProduct ? "product-images" : "service-images"}/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}.${ext}`;

      const { error } = await supabase.storage
        .from(bucket)
        .upload(path, file, { upsert: true, cacheControl: "3600" });

      if (error) throw error;

      const { data } = supabase.storage.from(bucket).getPublicUrl(path);
      if (!data?.publicUrl) throw new Error("Could not build the image URL");

      setForm((prev) => ({ ...prev, imageUrl: data.publicUrl }));
      toast.success("Image uploaded");
    } catch (error: any) {
      toast.error(error?.message || "Image upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function handleSave() {
    if (!form.name.trim() || !form.price.trim()) {
      toast.error("Name and price are required");
      return;
    }

    if (uploading) {
      toast.error("Wait for the image upload to finish");
      return;
    }

    const price = Number(form.price);
    if (!Number.isFinite(price) || price < 0) {
      toast.error("Enter a valid price");
      return;
    }

    try {
      setSaving(true);

      const payload: Record<string, unknown> = isProduct
        ? {
            name: form.name.trim(),
            description: form.description.trim(),
            price,
            stock_quantity: Number(form.stock) || 0,
            brand: form.brand.trim(),
            category: form.category,
            sub_category: form.subCategory,
            image_url: form.imageUrl || null,
            active: form.active,
          }
        : {
            name: form.name.trim(),
            description: form.description.trim(),
            base_price: price,
            estimated_time: Number(form.estimatedTime) || 60,
            category: form.category,
            image_url: form.imageUrl || null,
            active: form.active,
          };

      const query = item
        ? supabase.from(table).update(payload).eq("id", item.id)
        : supabase.from(table).insert([payload]);

      const { error } = await query;
      if (error) throw error;

      toast.success(
        item ? "Changes saved" : `${isProduct ? "Product" : "Package"} created`
      );
      onOpenChange(false);
      onSaved();
    } catch (error: any) {
      toast.error(error?.message || "Could not save changes");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!item) return;
    if (!confirm(`Delete "${item.name}"? This cannot be undone.`)) return;

    try {
      setDeleting(true);
      const { error } = await supabase.from(table).delete().eq("id", item.id);
      if (error) throw error;

      toast.success(isProduct ? "Product deleted" : "Package deleted");
      onOpenChange(false);
      onSaved();
    } catch (error: any) {
      toast.error(error?.message || "Could not delete this entry");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-3xl border-foreground/10 bg-card p-0 sm:max-w-3xl">
        <DialogHeader className="border-b border-foreground/10 px-6 py-5">
          <DialogTitle className="text-lg font-black uppercase tracking-tight">
            {item
              ? `Edit ${isProduct ? "product" : "package"}`
              : `New ${isProduct ? "product" : "package"}`}
          </DialogTitle>
        </DialogHeader>

        <div className="grid gap-5 px-6 py-6 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className={labelClass} htmlFor="catalog-name">
              Name
            </label>
            <input
              id="catalog-name"
              className={fieldClass}
              value={form.name}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder={isProduct ? "Alpine iLX-W650" : "Full audio build"}
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="catalog-price">
              {isProduct ? "Price" : "Base price"} (USD)
            </label>
            <input
              id="catalog-price"
              className={fieldClass}
              inputMode="decimal"
              value={form.price}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, price: e.target.value }))
              }
              placeholder="499"
            />
          </div>

          {isProduct ? (
            <div>
              <label className={labelClass} htmlFor="catalog-stock">
                Stock quantity
              </label>
              <input
                id="catalog-stock"
                className={fieldClass}
                inputMode="numeric"
                value={form.stock}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, stock: e.target.value }))
                }
              />
            </div>
          ) : (
            <div>
              <label className={labelClass} htmlFor="catalog-time">
                Estimated time (minutes)
              </label>
              <input
                id="catalog-time"
                className={fieldClass}
                inputMode="numeric"
                value={form.estimatedTime}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    estimatedTime: e.target.value,
                  }))
                }
              />
            </div>
          )}

          {isProduct && (
            <div>
              <label className={labelClass} htmlFor="catalog-brand">
                Brand
              </label>
              <input
                id="catalog-brand"
                className={fieldClass}
                value={form.brand}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, brand: e.target.value }))
                }
              />
            </div>
          )}

          <div>
            <label className={labelClass} htmlFor="catalog-category">
              {isProduct ? "Vehicle type" : "Category"}
            </label>
            <select
              id="catalog-category"
              className={fieldClass}
              value={form.category}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, category: e.target.value }))
              }
            >
              {(isProduct ? VEHICLE_CATEGORIES : SERVICE_CATEGORIES).map(
                (option) => (
                  <option key={option} value={option}>
                    {option.replace(/_/g, " ")}
                  </option>
                )
              )}
            </select>
          </div>

          {isProduct && (
            <div>
              <label className={labelClass} htmlFor="catalog-subcategory">
                Sub-category
              </label>
              <select
                id="catalog-subcategory"
                className={fieldClass}
                value={form.subCategory}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    subCategory: e.target.value,
                  }))
                }
              >
                {SUB_CATEGORIES.map((option) => (
                  <option key={option} value={option}>
                    {option.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="sm:col-span-2">
            <label className={labelClass} htmlFor="catalog-description">
              Description
            </label>
            <textarea
              id="catalog-description"
              className="min-h-24 w-full rounded-xl border border-foreground/15 bg-background px-3 py-2.5 text-sm font-medium outline-none focus:border-primary"
              value={form.description}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, description: e.target.value }))
              }
              placeholder="What the customer gets, in a sentence or two."
            />
          </div>

          <div className="sm:col-span-2">
            <span className={labelClass}>Picture</span>
            <div className="flex flex-col gap-3 rounded-2xl border border-foreground/10 p-3 sm:flex-row sm:items-center">
              <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-foreground/10 bg-foreground/[0.03]">
                {form.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={form.imageUrl}
                    alt={form.name || "Selected picture"}
                    className="h-full w-full object-contain p-1"
                  />
                ) : (
                  <ImagePlus className="m-auto h-7 w-7 text-foreground/20" />
                )}
              </div>

              <div className="flex flex-1 flex-col gap-2">
                <label
                  htmlFor="catalog-image-file"
                  className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-foreground/15 px-4 text-xs font-black uppercase tracking-widest hover:bg-foreground/5"
                >
                  {uploading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ImagePlus className="h-4 w-4" />
                  )}
                  {uploading ? "Uploading…" : "Upload image"}
                </label>
                <input
                  id="catalog-image-file"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploading}
                  onChange={(e) => handleUpload(e.target.files?.[0] ?? null)}
                />
                <input
                  className={fieldClass}
                  value={form.imageUrl}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, imageUrl: e.target.value }))
                  }
                  placeholder="…or paste an image URL"
                />
              </div>
            </div>
          </div>

          <label className="flex items-center gap-3 sm:col-span-2">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={form.active}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, active: e.target.checked }))
              }
            />
            <span className="text-sm font-bold">
              Visible on the public page
            </span>
          </label>
        </div>

        <div className="flex flex-col-reverse gap-3 border-t border-foreground/10 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          {item ? (
            <Button
              type="button"
              variant="outline"
              onClick={handleDelete}
              disabled={deleting || saving}
              className="h-11 gap-2 rounded-xl border-red-500/30 font-bold text-red-500 hover:bg-red-500/10"
            >
              {deleting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              Delete
            </Button>
          ) : (
            <span />
          )}

          <div className="flex gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
              className="h-11 rounded-xl border-foreground/15 font-bold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={saving || uploading}
              className="blue-gradient h-11 gap-2 rounded-xl font-bold text-white"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
