import type { Metadata, Viewport } from 'next'
import { headers } from 'next/headers'
import './globals.css'

export const metadata: Metadata = {
  title: 'CS Assistant',
  description: 'Customer Service WhatsApp AI Assistant',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    // Opaque status bar like in Safari: 'black-translucent' let the page run under it,
    // where iOS blurred the top of the header
    statusBarStyle: 'default',
    title: 'CS Assistant',
  },
  icons: {
    icon: [
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-192x192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
}

export const viewport: Viewport = {
  themeColor: '#ffffff',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  // Let the web app use the full screen; components pad themselves with safe-area insets
  viewportFit: 'cover',
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading the request makes every page render per request, so Next can give its
  // scripts the CSP nonce the middleware set (static pages would have none)
  await headers()
  return (
    <html lang="nl">
      <body className="h-dvh overflow-hidden">{children}</body>
    </html>
  )
}
