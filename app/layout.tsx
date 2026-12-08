import { AppDialogs } from "@/components/ui/app-dialogs";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Fraunces } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { ServiceWorkerRegister } from "@/components/pwa/service-worker-register";
import { PwaProvider } from "@/components/pwa/pwa-provider";
import { WindowTitlebar } from "@/components/pwa/window-titlebar";
import { appleStartupImages } from "@/lib/pwa/apple-startup-images";

const geistSans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
  display: "optional",
});

const geistMono = Geist_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  display: "optional",
});

// Distinctive editorial display face for headings (publishing-house feel).
const fraunces = Fraunces({
  variable: "--font-heading",
  subsets: ["latin"],
  display: "optional",
});

// Streaming can mount fresh text after an optional font arrives. Keep the face
// chosen at first paint for later content and controls in this document.
const preserveFirstPaintFonts = `(() => {
  if (!document.fonts) return;
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const faces = ["--font-sans", "--font-heading", "--font-mono"]
    .map(variable => [variable, ...style.getPropertyValue(variable).split(",")])
    .filter(parts => parts.length > 2);
  for (const [, family] of faces) document.fonts.load("16px " + family.trim(), "Sastra").catch(() => {});
  function choose() {
    if (document.readyState === "loading" && !document.querySelector("main, header, h1, form")) {
      requestAnimationFrame(choose);
      return;
    }
    for (const [variable, family, ...fallback] of faces) {
      if (!document.fonts.check("16px " + family.trim(), "Sastra")) {
        root.style.setProperty(variable, fallback.join(","));
      }
    }
  }
  requestAnimationFrame(choose);
})();`;

export const metadata: Metadata = {
  title: {
    default: "Sastra",
    template: "%s · Sastra",
  },
  description:
    "Project & publishing workflow planner for the Sastra team — tasks, chat, rights, budget, and AI-assisted planning.",
  applicationName: "Sastra",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Sastra",
    startupImage: appleStartupImages,
  },
  icons: {
    // iOS Home Screen icon (opaque; iOS applies its own rounded-corner mask).
    apple: "/icons/apple-touch-icon.png",
  },
  // `appleWebApp.capable` only emits the standard `mobile-web-app-capable`, but iOS still
  // keys apple-touch-startup-image launch screens off the Apple-prefixed tag.
  other: { "apple-mobile-web-app-capable": "yes" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfaf6" },
    { media: "(prefers-color-scheme: dark)", color: "#211831" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <script dangerouslySetInnerHTML={{ __html: preserveFirstPaintFonts }} />
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <WindowTitlebar />
          <PwaProvider>{children}</PwaProvider>
          <AppDialogs />
          <Toaster richColors position="top-right" />
          <ServiceWorkerRegister />
        </ThemeProvider>
      </body>
    </html>
  );
}
