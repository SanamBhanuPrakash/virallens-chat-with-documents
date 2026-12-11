import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Onest } from "next/font/google";
import "./globals.css";

const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-bricolage", display: "swap" });
const sans = Onest({ subsets: ["latin"], variable: "--font-onest", display: "swap" });
export const metadata: Metadata = { title: "ViralLens — answers you can check", description: "Ask questions of your own documents. Every answer links to the exact page it came from." };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" data-theme="auto" className={`${display.variable} ${sans.variable}`}><body>{children}</body></html>;
}
