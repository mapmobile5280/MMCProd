"use client";

// Force refresh to resolve Turbopack cache issue
import React, { useState, useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { Product, useCart } from "@/context/CartContext";
import { Button } from "@/components/ui/button";
import { CartDrawer } from "@/components/CartDrawer";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { CatalogItemEditor } from "@/components/admin/CatalogItemEditor";
import { motion, AnimatePresence } from "framer-motion";
import { ShoppingCart, Search, Filter, Trash2, Plus, Minus, Check, X, ArrowRight, Package, Ship, Truck, Radio, Shield, Zap, Speaker, Music, Box, Camera, Volume2, Lightbulb, Waves, Layers, Settings, Grid, LayoutGrid, List, Columns2, Columns3, Columns4, Award, Car, Info, Pencil, Heart } from "lucide-react";

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedVehicle, setSelectedVehicle] = useState<string>("All");
  const [selectedSubCategory, setSelectedSubCategory] = useState<string>("All");
  const [selectedBrand, setSelectedBrand] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [gridColumns, setGridColumns] = useState<2 | 3 | 4>(4);
  
  const { addToCart } = useCart();
  const router = useRouter();
  const isAdmin = useIsAdmin();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  const openEditor = (product: Product | null) => {
    setEditingProduct(product);
    setEditorOpen(true);
  };

  const buyOrAdd = (product: Product, closeDialog = false) => {
    if (product.is_digital) {
      setSelectedProduct(null);
      router.push(`/checkout/digital/${product.id}`);
      return;
    }
    if (Number(product.stock_quantity ?? 0) <= 0) {
      toast.error(`${product.name} is out of stock`);
      return;
    }
    addToCart(product);
    toast.success(`Added ${product.name} to cart`);
    if (closeDialog) setSelectedProduct(null);
  };

  useEffect(() => {
    fetchProducts();
  }, []);

  useEffect(() => {
    const saved = Number(localStorage.getItem("product_grid_columns"));
    if (saved === 2 || saved === 3 || saved === 4) {
      setGridColumns(saved);
    }
  }, []);

  const changeGridColumns = (columns: 2 | 3 | 4) => {
    setGridColumns(columns);
    localStorage.setItem("product_grid_columns", String(columns));
  };

  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [favoriteUserId, setFavoriteUserId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!active) return;

      setFavoriteUserId(user?.id || null);
      if (!user) return;

      const { data } = await supabase.from("favorites").select("product_id").eq("user_id", user.id);
      if (!active) return;

      setFavoriteIds(new Set((data || []).map((row: { product_id: string }) => row.product_id)));
    })();

    return () => {
      active = false;
    };
  }, []);

  const toggleFavorite = async (product: Product) => {
    if (!favoriteUserId) {
      window.location.href = "/login?redirect=/products";
      return;
    }

    const saved = favoriteIds.has(product.id);
    const next = new Set(favoriteIds);
    if (saved) next.delete(product.id);
    else next.add(product.id);
    setFavoriteIds(next);

    const { error } = saved
      ? await supabase.from("favorites").delete().eq("user_id", favoriteUserId).eq("product_id", product.id)
      : await supabase.from("favorites").insert({ user_id: favoriteUserId, product_id: product.id });

    if (error) {
      setFavoriteIds(favoriteIds);
      toast.error(error.message);
      return;
    }

    toast.success(saved ? `Removed ${product.name} from favorites` : `Saved ${product.name} to favorites`);
  };

  const gridColumnsClass =
    gridColumns === 2
      ? "grid-cols-1 sm:grid-cols-2 3xl:grid-cols-3"
      : gridColumns === 3
        ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 3xl:grid-cols-4"
        : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5";

  async function fetchProducts() {
    setLoading(true);
    // Supabase sends at most 1000 rows per request, so page through the catalog.
    const pageSize = 1000;
    const rows: Product[] = [];

    for (let from = 0; ; from += pageSize) {
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .eq("active", true)
        .order("name", { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) {
        toast.error("Failed to load products");
        setLoading(false);
        return;
      }

      rows.push(...(data || []));
      if (!data || data.length < pageSize) break;
    }

    setProducts(rows);
    setLoading(false);
  }

  const filteredProducts = products.filter((p) => {
    const matchesVehicle = selectedVehicle === "All" || (p.category && p.category === selectedVehicle);
    const matchesSubCategory = selectedSubCategory === "All" || (p.sub_category && p.sub_category === selectedSubCategory);
    const matchesBrand = selectedBrand === "All" || (p.brand && p.brand === selectedBrand);
    const matchesSearch = (p.name || '').toLowerCase().includes(searchQuery.toLowerCase()) || 
                          (p.description || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                          (p.brand || '').toLowerCase().includes(searchQuery.toLowerCase());
    return matchesVehicle && matchesSubCategory && matchesBrand && matchesSearch;
  });

  const isOutOfStock = (product: Product) =>
    !product.is_digital && Number(product.stock_quantity ?? 0) <= 0;

  const vehicleTypes = [
    { name: "All", icon: <Grid className="h-4 w-4" /> },
    { name: "Car", icon: <Car className="h-4 w-4" /> },
    { name: "Marine", icon: <Waves className="h-4 w-4" /> },
    { name: "Truck", icon: <Truck className="h-4 w-4" /> },
  ];

  const subCategories = [
    { name: "All", id: "All", icon: <Layers className="h-4 w-4" /> },
    { name: "Headunits", id: "HEAD_UNIT", icon: <Radio className="h-4 w-4" /> },
    { name: "Amplifiers", id: "AMPLIFIER", icon: <Volume2 className="h-4 w-4" /> },
    { name: "Subwoofers", id: "SUBWOOFER", icon: <Music className="h-4 w-4" /> },
    { name: "Speakers", id: "SPEAKERS", icon: <Speaker className="h-4 w-4" /> },
    { name: "Security", id: "SECURITY", icon: <Shield className="h-4 w-4" /> },
    { name: "Remote Start", id: "REMOTE_START", icon: <Zap className="h-4 w-4" /> },
    { name: "Lighting", id: "LIGHTING", icon: <Lightbulb className="h-4 w-4" /> },
    { name: "Custom Gear", id: "CUSTOM", icon: <Settings className="h-4 w-4" /> },
  ];

  const availableBrands = ["All", ...Array.from(new Set(products.map(p => p.brand).filter(Boolean))).sort()] as string[];
  const activeFilterCount = [
    selectedVehicle !== "All",
    selectedSubCategory !== "All",
    selectedBrand !== "All",
    searchQuery.trim() !== "",
  ].filter(Boolean).length;

  return (
    <div className="container mx-auto px-4 py-12 max-w-7xl">
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6 mb-12">
        <div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight uppercase mb-2">Professional Catalog</h1>
          <p className="text-foreground/60 max-w-xl text-lg">
            Authorized dealer of premium mobile electronics. 
            All products include professional mobile installation options.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full lg:w-auto">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground/40" />
            <input
              type="text"
              placeholder="Search products, brands, or features..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-3 rounded-2xl bg-foreground/5 border border-foreground/10 focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all text-sm"
            />
          </div>

          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              onClick={() => setShowMobileFilters((open) => !open)}
              className="lg:hidden flex-1 h-12 rounded-xl border-foreground/10 font-black uppercase tracking-widest text-[10px]"
            >
              <Filter className="mr-2 h-4 w-4" />
              {showMobileFilters ? "Hide Filters" : "Filters"}
              {activeFilterCount > 0 && (
                <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-[9px] text-primary-foreground">
                  {activeFilterCount}
                </span>
              )}
            </Button>
            <CartDrawer />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-8 mb-12">
        <div className={`${showMobileFilters ? "block" : "hidden"} lg:col-span-1 lg:block space-y-8`}>
          <div className="glass-card p-5 sm:p-6 rounded-2xl sm:rounded-3xl border border-foreground/10 space-y-6">
            <div>
              <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-primary mb-4 flex items-center gap-2">
                <Car className="h-3 w-3" /> Vehicle Type
              </h2>
              <div className="flex flex-col gap-2">
                {vehicleTypes.map((v) => (
                  <button
                    key={v.name}
                    onClick={() => setSelectedVehicle(v.name)}
                    className={`flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${
                      selectedVehicle === v.name 
                      ? "bg-primary text-white shadow-lg shadow-primary/20" 
                      : "hover:bg-foreground/5 text-foreground/60"
                    }`}
                  >
                    {v.icon}
                    {v.name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-primary mb-4 flex items-center gap-2">
                <Grid className="h-3 w-3" /> Categories
              </h2>
              <div className="flex flex-col gap-2 max-h-[400px] overflow-y-auto pr-2 scrollbar-thin scrollbar-thumb-white/10">
                {subCategories.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setSelectedSubCategory(cat.id)}
                    className={`flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${
                      selectedSubCategory === cat.id 
                      ? "bg-primary text-white shadow-lg shadow-primary/20" 
                      : "hover:bg-foreground/5 text-foreground/60"
                    }`}
                  >
                    {cat.icon}
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h2 className="text-[10px] font-black uppercase tracking-[0.2em] text-primary mb-4 flex items-center gap-2">
                <Award className="h-3 w-3" /> Top Brands
              </h2>
              <div className="flex flex-wrap gap-2">
                {availableBrands.slice(0, 15).map((b) => (
                  <button
                    key={b}
                    onClick={() => setSelectedBrand(b || "All")}
                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all ${
                      selectedBrand === b 
                      ? "bg-primary text-primary-foreground border-primary" 
                      : "border-foreground/10 text-foreground/50 hover:border-foreground/30"
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-3">
          <div className="mb-4 flex items-center justify-between gap-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
              {loading ? "Loading catalog" : `${filteredProducts.length} product${filteredProducts.length === 1 ? "" : "s"}`}
            </p>
            <div className="flex items-center gap-2">
              {viewMode === "grid" && (
                <div className="hidden sm:inline-flex rounded-xl border border-foreground/10 bg-foreground/5 p-1" role="group" aria-label="Grid columns">
                  {([2, 3, 4] as const).map((columns) => {
                    const Icon = columns === 2 ? Columns2 : columns === 3 ? Columns3 : Columns4;
                    return (
                      <button
                        key={columns}
                        type="button"
                        onClick={() => changeGridColumns(columns)}
                        aria-pressed={gridColumns === columns}
                        aria-label={`${columns} columns`}
                        title={`${columns} columns`}
                        className={`rounded-lg p-2 transition-colors ${
                          gridColumns === columns ? "bg-primary text-primary-foreground shadow-sm" : "text-foreground/50 hover:text-foreground"
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="inline-flex rounded-xl border border-foreground/10 bg-foreground/5 p-1" role="group" aria-label="Product view">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-pressed={viewMode === "grid"}
                className={`flex items-center gap-2 rounded-lg px-3 py-2 text-[10px] font-black uppercase tracking-widest transition-colors ${
                  viewMode === "grid" ? "bg-primary text-primary-foreground shadow-sm" : "text-foreground/50 hover:text-foreground"
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
                Grid
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-pressed={viewMode === "list"}
                className={`flex items-center gap-2 rounded-lg px-3 py-2 text-[10px] font-black uppercase tracking-widest transition-colors ${
                  viewMode === "list" ? "bg-primary text-primary-foreground shadow-sm" : "text-foreground/50 hover:text-foreground"
                }`}
              >
                <List className="h-4 w-4" />
                List
              </button>
              </div>
            </div>
          </div>

          {loading ? (
            <div className={viewMode === "grid" ? `grid ${gridColumnsClass} gap-6` : "flex flex-col gap-4"}>
              {[...Array(8)].map((_, i) => (
                <div key={i} className={`${viewMode === "grid" ? "h-[380px] sm:h-[450px]" : "h-40"} rounded-2xl sm:rounded-3xl bg-foreground/5 animate-pulse border border-foreground/10`} />
              ))}
            </div>
          ) : (
            <>
              {isAdmin && (
                <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3">
                  <p className="text-[11px] font-black uppercase tracking-widest text-primary">
                    Admin editing — click Edit on any product
                  </p>
                  <Button
                    onClick={() => openEditor(null)}
                    className="blue-gradient h-9 gap-2 rounded-xl px-4 text-xs font-bold text-white"
                  >
                    <Plus className="h-4 w-4" /> New product
                  </Button>
                </div>
              )}

              <div className={viewMode === "grid" ? `grid ${gridColumnsClass} gap-6` : "flex flex-col gap-4"}>
                <AnimatePresence mode="popLayout">
                  {filteredProducts.map((product) => (
                    <motion.div
                      key={product.id}
                      layout
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      className={`group relative flex bg-card border border-foreground/10 overflow-hidden transition-all hover:border-primary/40 hover:shadow-[0_0_40px_-15px_rgba(var(--primary-rgb),0.3)] ${
                        viewMode === "grid"
                          ? "flex-col rounded-2xl sm:rounded-3xl"
                          : "flex-row rounded-2xl"
                      }`}
                    >
                      <div 
                        className={`relative overflow-hidden cursor-pointer aspect-square shrink-0 bg-foreground/[0.03] ${
                          viewMode === "list" ? "w-28 sm:w-44" : "w-full"
                        }`}
                        onClick={() => setSelectedProduct(product)}
                      >
                        <Image
                          src={product.image_url || "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2"}
                          alt={product.name}
                          fill
                          className="object-contain p-3 sm:p-4 transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                        {viewMode === "grid" && (
                          <div className="absolute top-4 left-4 flex flex-wrap gap-2">
                            <span className="px-3 py-1 rounded-full bg-black/60 backdrop-blur-xl text-[9px] font-black uppercase tracking-widest border border-white/10 text-white">
                              {product.category}
                            </span>
                            {isOutOfStock(product) && (
                              <span className="px-3 py-1 rounded-full bg-red-500/90 text-[9px] font-black uppercase tracking-widest text-white">
                                Out of Stock
                              </span>
                            )}
                          </div>
                        )}
                        <div className="absolute bottom-4 right-4 translate-y-4 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 transition-all duration-300">
                           <div className="p-2 rounded-full bg-primary text-white shadow-xl">
                              <Info className="h-5 w-5" />
                           </div>
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditor(product);
                            }}
                            className="absolute top-3 right-3 z-20 flex items-center gap-1.5 rounded-full border border-foreground/15 bg-background/90 px-3 py-1.5 text-[10px] font-black uppercase tracking-widest shadow-lg backdrop-blur hover:bg-primary hover:text-white"
                          >
                            <Pencil className="h-3.5 w-3.5" /> Edit
                          </button>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-background/90 via-background/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
                      </div>
                      
                      <div className={`flex flex-col flex-1 ${viewMode === "list" ? "p-4 sm:p-5" : "p-6"}`}>
                        <div className={viewMode === "list" ? "mb-2" : "mb-4"}>
                          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-primary/60 mb-1">{product.brand}</p>
                          <h3 
                            className={`font-black leading-tight cursor-pointer hover:text-primary transition-colors ${
                              viewMode === "list" ? "text-base sm:text-lg" : "text-xl"
                            }`}
                            onClick={() => setSelectedProduct(product)}
                          >
                            {product.name}
                          </h3>
                        </div>

                        {viewMode === "list" && product.description && (
                          <p className="mb-3 line-clamp-2 text-xs sm:text-sm text-foreground/60 leading-relaxed">
                            {product.description}
                          </p>
                        )}

                        <div className={`flex items-center justify-between gap-3 mt-auto border-t border-foreground/10 ${
                          viewMode === "list" ? "pt-3" : "pt-6"
                        }`}>
                          <span className={`font-black text-primary ${viewMode === "list" ? "text-xl sm:text-2xl" : "text-2xl"}`}>${Number(product.price).toLocaleString()}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              aria-label={favoriteIds.has(product.id) ? `Remove ${product.name} from favorites` : `Save ${product.name} to favorites`}
                              aria-pressed={favoriteIds.has(product.id)}
                              onClick={(event) => {
                                event.stopPropagation();
                                void toggleFavorite(product);
                              }}
                              className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-colors ${
                                favoriteIds.has(product.id)
                                  ? "border-primary/40 bg-primary/10 text-primary"
                                  : "border-foreground/10 text-foreground/40 hover:border-primary/30 hover:text-primary"
                              }`}
                            >
                              <Heart className={`h-4 w-4 ${favoriteIds.has(product.id) ? "fill-current" : ""}`} />
                            </button>
                            <Button 
                              data-sound="cartAdd"
                              onClick={() => buyOrAdd(product)}
                              disabled={isOutOfStock(product)}
                              className="blue-gradient text-white font-bold h-10 px-5 sm:px-6 rounded-xl shadow-lg shadow-primary/20 shrink-0"
                            >
                              {isOutOfStock(product) ? "Out of Stock" : product.is_digital ? "Buy" : "Add"}
                            </Button>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>

              {filteredProducts.length === 0 && (
                <div className="text-center py-20 sm:py-32 glass-card rounded-3xl border border-foreground/10">
                  <Package className="h-16 w-16 text-foreground/10 mx-auto mb-6" />
                  <h3 className="text-2xl font-black uppercase tracking-tight">No products match</h3>
                  <p className="text-foreground/40 mt-2 max-w-sm mx-auto">Try broadening your search or switching filters to find the right gear.</p>
                  <Button 
                    variant="outline" 
                    onClick={() => {setSelectedVehicle("All"); setSelectedSubCategory("All"); setSelectedBrand("All"); setSearchQuery("");}}
                    className="mt-8 rounded-xl border-foreground/10 hover:bg-foreground/5 font-bold"
                  >
                    Reset All Filters
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <Dialog open={!!selectedProduct} onOpenChange={(open) => !open && setSelectedProduct(null)}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-[calc(100%-2rem)] sm:max-w-5xl p-0 overflow-hidden bg-card border-foreground/10 rounded-3xl">
          {selectedProduct && (
            <div className="flex flex-col md:flex-row h-full max-h-[90vh] overflow-y-auto md:overflow-hidden">
              <div className="md:w-1/2 relative aspect-square md:aspect-auto h-full min-h-[300px] bg-foreground/[0.03]">
                <Image
                  src={selectedProduct.image_url || "https://images.unsplash.com/photo-1549317661-bd32c8ce0db2"}
                  alt={selectedProduct.name}
                  fill
                  className="object-contain p-4 sm:p-6"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-transparent md:hidden" />
              </div>
              
              <div className="md:w-1/2 p-5 sm:p-8 lg:p-10 flex flex-col justify-between bg-card">
                <div>
                  <div className="flex items-center gap-3 mb-6">
                    <span className="px-3 py-1 rounded-full bg-primary/10 text-primary text-[10px] font-black uppercase tracking-widest border border-primary/20">
                      {selectedProduct.brand}
                    </span>
                    <span className="px-3 py-1 rounded-full bg-foreground/5 text-foreground/50 text-[10px] font-black uppercase tracking-widest border border-foreground/10">
                      {(selectedProduct.sub_category || '').replace('_', ' ')}
                    </span>
                  </div>
                  
                  <h2 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight uppercase mb-5 leading-tight">
                    {selectedProduct.name}
                  </h2>

                  <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-foreground/10 bg-foreground/5 p-3 md:hidden">
                    <div>
                      <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Price</p>
                      <p className="text-xl font-black text-primary">${Number(selectedProduct.price).toLocaleString()}</p>
                    </div>
                    <Button
                      data-sound="cartAdd"
                      onClick={() => buyOrAdd(selectedProduct, true)}
                      disabled={isOutOfStock(selectedProduct)}
                      className="blue-gradient text-white font-black h-11 px-6 rounded-xl text-sm shadow-lg shadow-primary/20"
                    >
                      {isOutOfStock(selectedProduct)
                        ? "Out of Stock"
                        : selectedProduct.is_digital
                          ? "Buy Digital"
                          : "Add to Cart"}
                    </Button>
                  </div>
                  
                  <div className="prose prose-invert max-w-none">
                    <p className="text-lg text-foreground/70 leading-relaxed mb-8">
                      {selectedProduct.description}
                    </p>
                    
                    <div className="grid grid-cols-2 gap-6 py-6 border-y border-foreground/10">
                      <div>
                        <h4 className="text-[10px] font-black uppercase tracking-widest text-primary mb-2">Availability</h4>
                        {isOutOfStock(selectedProduct) ? (
                          <div className="flex items-center gap-2 text-sm font-bold text-red-500">
                            <X className="h-4 w-4" /> Out of stock — contact us
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 text-sm font-bold text-green-500">
                            <Check className="h-4 w-4" />{" "}
                            {selectedProduct.is_digital
                              ? "Instant digital delivery — no shipping"
                              : `In stock — ${Number(selectedProduct.stock_quantity ?? 0)} available`}
                          </div>
                        )}
                      </div>
                      <div>
                        <h4 className="text-[10px] font-black uppercase tracking-widest text-primary mb-2">Category</h4>
                        <div className="flex items-center gap-2 text-sm font-bold text-foreground/60 capitalize">
                          {selectedProduct.category}{selectedProduct.is_digital ? "" : " Professional Gear"}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-12 pt-8 border-t border-foreground/10 hidden md:flex flex-col sm:flex-row items-center justify-between gap-6">
                  <div className="text-center sm:text-left">
                    <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40 mb-1">Total Product Price</p>
                    <p className="text-4xl font-black text-primary">${Number(selectedProduct.price).toLocaleString()}</p>
                  </div>
                  <Button 
                    data-sound="cartAdd"
                    onClick={() => buyOrAdd(selectedProduct, true)}
                    disabled={isOutOfStock(selectedProduct)}
                    size="lg"
                    className="w-full sm:w-auto blue-gradient text-white font-black h-14 px-10 rounded-2xl text-lg shadow-xl shadow-primary/30"
                  >
                    {isOutOfStock(selectedProduct)
                      ? "Out of Stock"
                      : selectedProduct.is_digital
                        ? "Buy Digital"
                        : "Add to Cart"}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <CatalogItemEditor
        kind="product"
        item={editingProduct}
        open={editorOpen}
        onOpenChange={setEditorOpen}
        onSaved={fetchProducts}
      />
    </div>
  );
}
