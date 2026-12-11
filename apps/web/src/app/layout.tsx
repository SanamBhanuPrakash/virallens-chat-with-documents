import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Caveat, Onest } from "next/font/google";
import "./globals.css";

const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-bricolage", display: "swap", axes: ["opsz", "wdth"] });
const sans = Onest({ subsets: ["latin"], variable: "--font-onest", display: "swap" });
const hand = Caveat({ subsets: ["latin"], variable: "--font-caveat", display: "swap", weight: ["500", "700"] });
export const metadata: Metadata = { title: "ViralLens: ask your documents, check the page", description: "Ask questions of your own documents. Every answer links to the exact line on the original page, or tells you it can't find one." };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };
// Applies the saved theme before first paint (no flash).
const themeScript = `try{var t=localStorage.getItem('vl-theme');document.documentElement.dataset.theme=(t==='light'||t==='dark')?t:'auto'}catch(e){}`;
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="auto" className={`${display.variable} ${sans.variable} ${hand.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body><a href="#main" className="skip">Skip to content</a>{children}</body>
    </html>
  );
}
