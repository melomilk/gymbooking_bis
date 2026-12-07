import type { Metadata } from "next";
import "./globals.css";
import Providers from "@/components/Providers";
import Header from "@/components/Header";
import Logo from "@/components/Logo";

export const metadata: Metadata = {
  title: "PulseGym",
  description: "Book group fitness classes at our gym branches.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* Inter: body text, Unbounded: headings (both have Cyrillic for kk/ru), Space Grotesk: logo */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@700&family=Unbounded:wght@600;700;800&display=swap" />
      </head>
      <body>
        <Providers>
          <Header />
          <main className="container">{children}</main>
          <footer className="site-footer">
            <Logo inverted />
            <span>© {new Date().getFullYear()} PulseGym</span>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
