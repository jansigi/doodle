import type { Metadata } from "next";
import localFont from "next/font/local";
import { AudioLines } from "lucide-react";
import { THEME_SCRIPT, ThemeSwitch } from "./theme-switch";
import "./globals.css";

const geistSans = localFont({
  src: "./fonts/GeistVF.woff",
  variable: "--font-geist-sans",
  weight: "100 900",
});

const geistMono = localFont({
  src: "./fonts/GeistMonoVF.woff",
  variable: "--font-geist-mono",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "Worship-Band-Planer",
  description: "Semesterplanung für die Worship-Band",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // The theme script adds the `dark` class before React hydrates.
    <html lang="de" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable}`}>
        <header className="border-b border-slate-200/80 bg-surface">
          {/* Not a link: band members land on their doodle and should not
              wander off to the create page. */}
          <div className="mx-auto flex h-14 max-w-6xl items-center gap-2.5 px-4 sm:px-6">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-indigo-600 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.16)]">
              <AudioLines className="h-4 w-4" strokeWidth={2.25} aria-hidden />
            </span>
            <span className="text-sm font-semibold tracking-tight text-slate-900">
              Worship-Band-Planer
            </span>
            <div className="ml-auto">
              <ThemeSwitch />
            </div>
          </div>
        </header>
        {/* Full-bleed sections use 100vw, which counts a visible scrollbar
            and so would stick out by half its width. Clip that strip here
            (clip, not hidden, so sticky elements keep working). */}
        <div className="overflow-x-clip">
          <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
