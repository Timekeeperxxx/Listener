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
  it.each(['anonymous', null])('uses only the displayed remote cover with crossOrigin=%s', async crossOrigin => {
    const artwork = { currentSrc: 'https://covers.example/record.jpg', crossOrigin, decode: vi.fn().mockResolvedValue(undefined) }
    const drawImage = vi.fn()
    const secondImage = vi.fn()
    vi.stubGlobal('location', new URL('https://listener.example'))
    vi.stubGlobal('Image', secondImage)
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({
      drawImage, getImageData: () => ({ data: new Uint8ClampedArray([0, 255, 0, 255]) }),
    }) }) })
    await expect(sampleCoverHue(artwork as unknown as HTMLImageElement)).resolves.toBe(crossOrigin ? 120 : undefined)
    expect(secondImage).not.toHaveBeenCalled()
    expect(artwork.crossOrigin).toBe(crossOrigin)
    expect(drawImage).toHaveBeenCalledTimes(crossOrigin ? 1 : 0)
    if (crossOrigin) expect(drawImage).toHaveBeenCalledWith(artwork, 0, 0, 16, 16)
  })
})
