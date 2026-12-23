import type { Metadata } from "next";
import "./globals.css";
import { SiteFrame } from "@/components/SiteFrame";
import { Toaster } from "@/components/ui/sonner";
import { CartProvider } from "@/context/CartContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { AuthProvider } from "@/context/AuthContext";
import { ProfileGate } from "@/components/auth/ProfileGate";
import { SoundProvider } from "@/lib/sound/SoundProvider";
import ErrorReporter from "@/components/ErrorReporter";
import ErrorLogger from "@/components/ErrorLogger";

export const metadata: Metadata = {
  title: "MAPmobile | Mobile Automotive Pro - Denver Metro",
  description: "Professional mobile electronics installation in the Denver Metro area. Remote starts, car audio, alarms, and more - we come to you.",
  icons: {
    icon: "/favicon.png",
    shortcut: "/favicon.png",
    apple: "/favicon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The assistant has no AI key in production yet. Keep its button hidden until
  // OPENAI_API_KEY is configured.
  const assistantEnabled = Boolean(process.env.OPENAI_API_KEY);
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var stored = localStorage.getItem('theme');
                  var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                  var theme = stored || 'system';
                  var resolved = theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme;
                  document.documentElement.classList.add(resolved);
                } catch (e) {
                  document.documentElement.classList.add('dark');
                }
              })();
            `,
          }}
        />
      </head>
      {/*
        Extensions (Grammarly adds data-gr-ext-installed / data-new-gr-c-s-check-loaded)
        write attributes onto <body> after the HTML is served, which React reports
        as an un-patchable mismatch. Suppressing it here covers attributes only;
        our own markup is still checked normally.
      */}
      <body className="antialiased overflow-x-hidden max-w-[100vw]" suppressHydrationWarning>
        <ErrorReporter />
        <ErrorLogger />
        <AuthProvider>
          <CartProvider>
            <ThemeProvider>
              <SoundProvider>
              <ProfileGate>
                <SiteFrame assistantEnabled={assistantEnabled}>{children}</SiteFrame>
              </ProfileGate>
              <Toaster position="top-center" />
              </SoundProvider>
            </ThemeProvider>
          </CartProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
