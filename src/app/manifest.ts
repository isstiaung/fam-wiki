import type { MetadataRoute } from 'next'

/**
 * Installable web app. On Android, `share_target` puts Family Wiki in the
 * share sheet, so a WhatsApp voice note or photo from a grandparent can be
 * shared straight into "Add a memory" (iOS doesn't support web share targets).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Family Wiki',
    short_name: 'Family',
    description: 'Our family, together in one place.',
    start_url: '/',
    display: 'standalone',
    // The page's own white, so the status bar and the splash screen match the
    // wiki's header instead of an old brown.
    background_color: '#ffffff',
    theme_color: '#ffffff',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    share_target: {
      action: '/share',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: {
        title: 'title',
        text: 'text',
        url: 'url',
        files: [{ name: 'files', accept: ['image/*', 'audio/*', 'video/*', 'application/pdf', '.opus'] }],
      },
    },
  }
}
