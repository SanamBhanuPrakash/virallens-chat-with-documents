import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Next, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-jakarta", display: "swap" });
const atkinson = Atkinson_Hyperlegible_Next({ subsets: ["latin"], variable: "--font-atkinson", display: "swap", weight: ["400", "600", "700"], adjustFontFallback: false });   // Next has no fallback metrics for this face
export const metadata: Metadata = { title: "ViralLens: ask your documents, check the page", description: "Ask questions of your own documents. Every answer links to the exact line on the original page, or tells you it can't find one." };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };
// Resolves the saved choice (auto, light or dark) to light or dark before first paint, so there is no flash.
const themeScript = `(function(){var t;try{t=localStorage.getItem('vl-theme')}catch(e){}if(t==='auto')t=window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';else if(t!=='dark')t='light';document.documentElement.dataset.theme=t})()`;
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${jakarta.variable} ${atkinson.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body><a href="#main" className="skip">Skip to content</a>{children}</body>
    </html>
  );
}
