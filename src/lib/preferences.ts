import type { AppSettings } from '../types'

export type Appearance = 'system' | 'light' | 'dark'

export const audioQualities = [
  { value: 'auto', label: '自动 · MP3' },
  { value: 'standard', label: '128 kbps' },
  { value: 'high', label: '320 kbps' },
  { value: 'lossless', label: '无损 FLAC' },
  { value: 'hires', label: 'Hi-Res FLAC' },
] as const satisfies readonly { value: AppSettings['audioQuality']; label: string }[]

export const defaultSettings = (): AppSettings => ({
  volume: 0.7, animatedBackground: true, lyricOffset: 0, audioQuality: 'auto',
  lyrics: { fontScale: 100, lineHeight: 1.5, showTranslation: true, showRomanization: false },
  autoplayRadio: false,
  smartMix: false, preloadNext: true, closeToTray: true, cacheLimitMb: 64,
  menubarLyrics: false,
  shortcuts: { enabled: true, toggle: 'Control+Alt+Space', next: 'Control+Alt+ArrowRight', previous: 'Control+Alt+ArrowLeft', main: 'Control+Alt+KeyM' },
})
