import type { Metadata, Viewport } from "next";
import { Literata, Lora, Merriweather, Be_Vietnam_Pro } from "next/font/google";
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
  preload: false,
});

const merriweather = Merriweather({
  subsets: ["vietnamese", "latin"],
  weight: ["400", "700"],
  variable: "--font-merriweather",
  display: "swap",
  preload: false,
});

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["vietnamese", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-be-vietnam",
  display: "swap",
});

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("truyenam:theme");var bg=localStorage.getItem("truyenam:theme-bg");if(t){document.documentElement.setAttribute("data-reader-theme",t);}if(bg){var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",bg);}}catch(e){}})();`;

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
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-dvh-safe font-reader-be-vietnam antialiased">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
