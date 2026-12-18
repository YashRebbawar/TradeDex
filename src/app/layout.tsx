import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, IBM_Plex_Sans } from "next/font/google";
import "./globals.css";

// Bricolage Grotesque for headings and big figures; IBM Plex Sans for reading and prices (tabular figures).
const display = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"], axes: ["opsz", "wdth"] });
const plex = IBM_Plex_Sans({ variable: "--font-plex", subsets: ["latin"], weight: ["400", "500", "600", "700"] });

export const metadata: Metadata = {
  title: { default: "Day Trading Desk", template: "%s · Day Trading Desk" },
  description: "Run one day trade from setup to exit and keep an honest record of every trade.",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Desk", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#0d1220",
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${plex.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
