// Group chromatic pixels by hue so complementary colors do not average to gray.
export function dominantCoverHue(pixels: Uint8ClampedArray): number | undefined {
  const weights = new Array<number>(12).fill(0)
  const offsets = new Array<number>(12).fill(0)
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
    const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min
    if (pixels[i + 3] < 128 || chroma < 18) continue
    const sector = max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4
    const hue = (sector * 60 + 360) % 360
    const bin = Math.round(hue / 30) % 12
    weights[bin] += chroma
    offsets[bin] += ((hue - bin * 30 + 540) % 360 - 180) * chroma
  }
  const strongest = Math.max(...weights)
  if (!strongest) return undefined
  const bin = weights.indexOf(strongest)
  return Math.round(bin * 30 + offsets[bin] / strongest + 360) % 360
}

export async function sampleCoverHue(image: HTMLImageElement) {
  const url = new URL(image.currentSrc || image.src)
  let source = image
  if ((url.protocol === 'https:' || url.protocol === 'http:') && url.origin !== location.origin && !image.crossOrigin) {
    // Ask permission to read the remote pixels without changing the displayed artwork.
    source = new Image()
    source.crossOrigin = 'anonymous'
    source.decoding = 'async'
    source.src = url.href
  }
  try { await source.decode() } catch { return undefined }
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 16
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  try {
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    return dominantCoverHue(ctx.getImageData(0, 0, canvas.width, canvas.height).data)
  } catch (error) {
    // A cover can be displayed even when its origin forbids reading pixels.
    if (error instanceof DOMException && error.name === 'SecurityError') return undefined
    throw error
  }
}
