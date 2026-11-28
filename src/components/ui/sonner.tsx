"use client"

import { Toaster as Sonner, ToasterProps } from "sonner"
import { useTheme } from "@/context/ThemeContext"

/**
 * Sonner is themed from this app's own ThemeContext, not next-themes: the site
 * sets the theme via a cookie/localStorage and never wraps next-themes, so its
 * hook always reported "system" and toasts could render light on a dark page.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  const { resolvedTheme } = useTheme()

  return (
    <Sonner
      theme={resolvedTheme}
      className="toaster group"
      // Cap the stack so a burst of notifications can never grow past the
      // viewport on a short screen, and show them expanded: collapsed cards sit
      // as slivers behind the newest until hovered, which hides the message the
      // user was just told.
      visibleToasts={3}
      expand
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
