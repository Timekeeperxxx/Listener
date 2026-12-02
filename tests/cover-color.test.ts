import { afterEach, describe, expect, it, vi } from 'vitest'
import { dominantCoverHue, sampleCoverHue } from '../src/lib/cover-color'

afterEach(() => vi.unstubAllGlobals())

describe('cover color sampling', () => {
  it('finds the dominant hue without averaging it into a complementary color', () => {
    const pixels = new Uint8ClampedArray([255, 0, 4, 255, 255, 4, 0, 255, 0, 255, 255, 255])
    expect(dominantCoverHue(pixels)).toBe(0)
  })
  it('ignores transparent, gray and near-neutral pixels', () => {
    expect(dominantCoverHue(new Uint8ClampedArray([255, 0, 0, 0, 190, 190, 190, 255, 20, 24, 20, 255]))).toBeUndefined()
    expect(dominantCoverHue(new Uint8ClampedArray([128, 128, 128, 255, 40, 160, 40, 255]))).toBe(120)
  })
  it.each([true, false])('keeps the displayed remote cover when CORS permission is %s', async allowed => {
    const artwork = { currentSrc: 'https://covers.example/record.jpg', crossOrigin: null }
    const drawImage = vi.fn()
    const anonymousLoad = vi.fn()
    vi.stubGlobal('location', new URL('https://listener.example'))
    vi.stubGlobal('Image', class {
      crossOrigin = ''
      set src(url: string) { anonymousLoad(url, this.crossOrigin) }
      async decode() { if (!allowed) throw new DOMException('Cross-origin image could not be decoded', 'EncodingError') }
    })
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({
      drawImage, getImageData: () => ({ data: new Uint8ClampedArray([0, 255, 0, 255]) }),
    }) }) })
    await expect(sampleCoverHue(artwork as HTMLImageElement)).resolves.toBe(allowed ? 120 : undefined)
    expect(anonymousLoad).toHaveBeenCalledWith(artwork.currentSrc, 'anonymous')
    expect(artwork.crossOrigin).toBeNull()
    expect(drawImage).toHaveBeenCalledTimes(allowed ? 1 : 0)
  })
})
