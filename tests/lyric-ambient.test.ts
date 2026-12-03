import { describe, expect, it, vi } from 'vitest'
import { paintLyricAmbient } from '../src/lib/lyric-ambient'

const artwork = { currentSrc: 'data:image/png;base64,AA==', naturalWidth: 600, naturalHeight: 400, crossOrigin: null }

function canvasFixture() {
  const context = {
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(6 * 4 * 4).fill(190) })),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    fillRect: vi.fn(),
  }
  const canvas = { width: 0, height: 0, getContext: vi.fn(() => context) }
  return { canvas, context, element: canvas as unknown as HTMLCanvasElement }
}

describe('lyric ambient texture', () => {
  it('samples the displayed image once at its aspect ratio and bakes the gradients into a tiny bitmap', () => {
    const { canvas, context, element } = canvasFixture()
    expect(paintLyricAmbient(element, artwork as HTMLImageElement)).toBe(true)
    expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(artwork, 0, 0, 6, 4)
    expect(context.getImageData).toHaveBeenCalledExactlyOnceWith(0, 0, 6, 4)
    expect(canvas.width).toBe(48)
    expect(canvas.height).toBe(32)
    expect(context.fillRect).toHaveBeenCalledTimes(4)
  })

  it('leaves the static background intact for an opaque remote cover', () => {
    const { canvas, element } = canvasFixture()
    vi.stubGlobal('location', new URL('https://listener.example'))
    try {
      const remote = { ...artwork, currentSrc: 'https://cdn.example/art.jpg' }
      expect(paintLyricAmbient(element, remote as HTMLImageElement)).toBe(false)
      expect(canvas.getContext).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })

  it('falls back when a redirect prevents reading the decoded pixels', () => {
    const { context, element } = canvasFixture()
    context.getImageData.mockImplementation(() => { throw new DOMException('Opaque image', 'SecurityError') })
    expect(paintLyricAmbient(element, artwork as HTMLImageElement)).toBe(false)
    expect(context.fillRect).not.toHaveBeenCalled()
  })
})
