import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Bricolage_Grotesque, Instrument_Sans, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--f-display" });
const sans = Instrument_Sans({ subsets: ["latin"], variable: "--f-sans" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "600"], variable: "--f-mono" });

export const metadata: Metadata = { title: "TripSplit", description: "Plan the route, split the costs." };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={[display.variable, sans.variable, mono.variable].join(" ")}>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
