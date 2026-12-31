export default function manifest() {
  return {
    name: 'Thu Chi Gia Đình',
    short_name: 'Thu Chi Gia Đình',
    description: 'Cùng nhau vun vén tổ ấm',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#F8F7FC',
    theme_color: '#5B21B6',
    lang: 'vi-VN',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
