"use client";

import React, { useEffect, useState } from "react";
import { Sun, Moon } from "lucide-react";
import { useTheme } from "@/context/ThemeContext";

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = resolvedTheme === "dark";

  // Flip whatever the page is actually showing. Toggling off `theme` alone
  // made the first click a no-op whenever the theme was still "system".
  const toggleTheme = () => {
    setTheme(isDark ? "light" : "dark");
  };

  if (!mounted) {
    return (
      <div className="p-2 rounded-xl bg-white/5 border border-white/10 w-9 h-9" />
    );
  }

  return (
    <button
      onClick={toggleTheme}
      className="relative p-2 rounded-xl bg-foreground/5 border border-foreground/10 hover:bg-foreground/10 transition-all group flex items-center justify-center"
      aria-label="Toggle theme"
      title={`Switch to ${isDark ? "light" : "dark"} mode`}
    >
      <div className="relative w-5 h-5 flex items-center justify-center">
        {!isDark ? (
          <Sun className="h-5 w-5 text-amber-500 transition-all" />
        ) : (
          <Moon className="h-5 w-5 text-blue-400 transition-all" />
        )}
      </div>
    </button>
  );
}
