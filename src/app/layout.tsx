import type { Metadata, Viewport } from "next";
import {
  Literata,
  Lora,
  Merriweather,
  Be_Vietnam_Pro,
} from "next/font/google";
import "@/styles/globals.css";
import { AppProviders } from "@/components/reader/AppProviders";

const literata = Literata({
  subsets: ["vietnamese", "latin"],
  variable: "--font-literata",
  display: "swap",
});

const lora = Lora({
  subsets: ["vietnamese", "latin"],
  variable: "--font-lora",
  display: "swap",
});

const merriweather = Merriweather({
  subsets: ["vietnamese", "latin"],
  weight: ["400", "700"],
  variable: "--font-merriweather",
  display: "swap",
});

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["vietnamese", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-be-vietnam",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#121418",
};

export const metadata: Metadata = {
  title: "Mặc Thanh — Thư Các Đọc & Nghe Truyện Chữ",
  description:
    "Thư các đọc và nghe truyện chữ tiếng Việt bảo vệ mắt, tối ưu cho iPhone OLED và Desktop 144Hz.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Mặc Thanh",
  },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      data-reader-theme="soft-dark"
      suppressHydrationWarning
      className={`${literata.variable} ${lora.variable} ${merriweather.variable} ${beVietnamPro.variable}`}
    >
      <body className="min-h-dvh-safe font-reader-be-vietnam antialiased selection:bg-amber-500/25">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
