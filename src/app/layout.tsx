import type { Metadata } from "next";
import { Source_Sans_3 } from "next/font/google";
import { DataProvider } from "@/components/data-provider";
import "./globals.css";

// Source Sans (the current name of Source Sans Pro) for all text
const source = Source_Sans_3({
  variable: "--font-source",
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
