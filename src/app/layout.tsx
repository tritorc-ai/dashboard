import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { DataProvider } from "@/components/data-provider";
import "./globals.css";

// Inter for all text (same as the TRITORC Lead Desk)
const source = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

export const metadata: Metadata = {
  title: "TRITORC Social Analytics",
  description: "Instagram, LinkedIn and Facebook performance for the TRITORC marketing team.",
};

// Applies the saved theme before first paint to avoid a light/dark flash.
const themeScript = `try{var t=localStorage.getItem('tritorc_theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={source.variable}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen antialiased">
        <DataProvider>{children}</DataProvider>
      </body>
    </html>
  );
}
