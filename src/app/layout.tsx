import { Suspense } from "react";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import MigrationBanner from "@/components/MigrationBanner";
import DiscordConnectBanner from "@/components/DiscordConnectBanner";
import InAppBrowserBanner from "@/components/InAppBrowserBanner";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "YanLearn",
  description: "Education for all",
  icons: {
    icon: [
      {
        url: "/logo.svg",
        type: "image/svg+xml",
      },
    ],
  },
};

import { NotificationProvider } from "@/components/Notification";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { getServerLang } from "@/lib/i18n/server";
import { langLocale } from "@/lib/i18n/lang";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const lang = await getServerLang();
  return (
    <html lang={langLocale(lang)}>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <I18nProvider initialLang={lang}>
        <NotificationProvider>
          <Suspense fallback={null}>
            <InAppBrowserBanner />
            <MigrationBanner />
            <DiscordConnectBanner />
          </Suspense>
          {children}
        </NotificationProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
