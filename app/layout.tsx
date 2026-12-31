// @ts-nocheck
import './globals.css';
import { Be_Vietnam_Pro } from 'next/font/google';

// Self-hosted by Next at build time: no render-blocking Google Fonts
// request on every cold open.
const beVietnamPro = Be_Vietnam_Pro({
  subsets: ['vietnamese'],
  weight: ['400', '600', '700', '800'],
  display: 'swap',
});
export const metadata = {
  metadataBase: new URL('https://thu-chi-gia-dinh-cong-dong.vercel.app'),
  title: 'Thu Chi Gia Đình — Quản lý tài chính gia đình',
  description: 'Cùng nhau vun vén tổ ấm',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Thu Chi Gia Đình',
    statusBarStyle: 'default',
  },
  icons: {
    icon: '/icon',
    apple: '/icon',
  },
  openGraph: {
    title: 'Thu Chi Gia Đình — Quản lý tài chính gia đình',
    description: 'Cùng nhau vun vén tổ ấm',
    url: '/',
    siteName: 'Thu Chi Gia Đình',
    locale: 'vi_VN',
    type: 'website',
    images: [{ url: '/og-thu-chi-gia-dinh.jpg', width: 1200, height: 630, alt: 'Thu Chi Gia Đình — Cùng nhau vun vén tổ ấm' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Thu Chi Gia Đình — Quản lý tài chính gia đình',
    description: 'Cùng nhau vun vén tổ ấm',
    images: ['/og-thu-chi-gia-dinh.jpg'],
  },
};
export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#5B21B6' };
export default function RootLayout({ children }) {
  return (
    <html lang="vi" className={beVietnamPro.className}>
      <head>
      </head>
      <body>{children}</body>
    </html>
  );
}
