"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Heart, Loader2, ShoppingBag, ShoppingCart, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { type Product, useCart } from "@/context/CartContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

interface FavoriteRow {
  id: string;
  product_id: string;
  created_at: string;
  products: Product | null;
}

export default function FavoritesPage() {
  const [favorites, setFavorites] = useState<FavoriteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const { addToCart } = useCart();

  const load = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setLoading(false);
      return;
    }

    const { data, error } = await supabase
      .from("favorites")
      .select(
        "id, product_id, created_at, products (id, name, description, price, category, sub_category, image_url, weight_lbs, brand)"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error) {
      toast.error(error.message);
    } else {
      setFavorites((data as unknown as FavoriteRow[]) || []);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (favorite: FavoriteRow) => {
    setRemovingId(favorite.id);
    const { error } = await supabase.from("favorites").delete().eq("id", favorite.id);

    if (error) {
      toast.error(error.message);
    } else {
      setFavorites((current) => current.filter((row) => row.id !== favorite.id));
      toast.success("Removed from favorites");
    }

    setRemovingId(null);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary">
            <Heart className="h-3.5 w-3.5" /> Saved
          </p>
          <h1 className="mt-1 text-3xl font-black uppercase italic tracking-tight">Favorites</h1>
          <p className="mt-1 text-sm text-foreground/50">Products you saved for later.</p>
        </div>
        <Button asChild variant="outline" className="border-white/10 h-11 font-black uppercase tracking-widest text-[10px]">
          <Link href="/products">
            <ShoppingBag className="mr-2 h-4 w-4" /> Browse products
          </Link>
        </Button>
      </div>

      {loading ? (
        <div className="flex justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : favorites.length === 0 ? (
        <Card className="glass-card rounded-3xl border-dashed border-white/10 py-20 text-center">
          <CardContent className="space-y-4">
            <Heart className="mx-auto h-12 w-12 text-foreground/20" />
            <p className="font-bold uppercase tracking-widest text-foreground/40">Nothing saved yet</p>
            <p className="text-sm text-foreground/40">Tap the heart on any product to keep it here.</p>
            <Button asChild className="blue-gradient border-none">
              <Link href="/products">Find products</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {favorites.map((favorite) => {
            const product = favorite.products;
            return (
              <Card key={favorite.id} className="glass-card overflow-hidden rounded-3xl border-white/10">
                <div className="relative aspect-square bg-foreground/[0.03]">
                  <Image
                    src={product?.image_url || "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2"}
                    alt={product?.name || "Saved product"}
                    fill
                    className="object-contain p-4"
                  />
                </div>
                <CardContent className="space-y-3 p-5">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-primary/60">
                      {product?.brand || product?.category || "Product"}
                    </p>
                    <p className="font-black leading-tight">{product?.name || "Product no longer listed"}</p>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xl font-black text-primary">
                      {product?.price != null ? `$${Number(product.price).toLocaleString()}` : "—"}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        data-sound="cartAdd"
                        onClick={() => {
                          if (!product) return;
                          addToCart(product);
                          toast.success(`Added ${product.name} to cart`);
                        }}
                        disabled={!product}
                        className="blue-gradient h-9 border-none text-[10px] font-black uppercase tracking-widest"
                      >
                        <ShoppingCart className="mr-1.5 h-3.5 w-3.5" /> Add
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`Remove ${product?.name || "product"} from favorites`}
                        onClick={() => void remove(favorite)}
                        disabled={removingId === favorite.id}
                        className="border-white/10 h-9 w-9 p-0 text-[10px] font-black uppercase tracking-widest"
                      >
                        {removingId === favorite.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
