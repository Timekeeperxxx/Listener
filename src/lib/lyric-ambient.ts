// Reuse the displayed image. A display-only CDN cover cannot be sampled.
export function paintLyricAmbient(canvas: HTMLCanvasElement, cover: HTMLImageElement) {
  const url = new URL(cover.currentSrc || cover.src)
  if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== location.origin && cover.crossOrigin === null) return false

  const scale = 6 / Math.max(cover.naturalWidth, cover.naturalHeight)
  const width = Math.max(1, Math.round(cover.naturalWidth * scale))
  const height = Math.max(1, Math.round(cover.naturalHeight * scale))
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return false

  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(cover, 0, 0, width, height)
  let samples: ImageData
  try {
    samples = ctx.getImageData(0, 0, width, height)
  } catch (error) {
    // A same-origin image may have redirected to an opaque CDN response.
    if (error instanceof DOMException && error.name === 'SecurityError') return false
    throw error
  }

  // Blend four cover regions into a low-frequency texture once. The displayed
  // canvas only moves via CSS transforms; it keeps this small backing bitmap.
  canvas.width = width * 8
  canvas.height = height * 8
  const radius = Math.max(canvas.width, canvas.height) * .82
  for (const [x, y] of [[.2, .2], [.8, .2], [.2, .8], [.8, .8]]) {
    const index = (Math.floor(y * height) * width + Math.floor(x * width)) * 4
    const [r, g, b] = samples.data.subarray(index, index + 3)
    const cx = x * canvas.width, cy = y * canvas.height
    const light = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius)
    light.addColorStop(0, `rgba(${r}, ${g}, ${b}, .95)`)
    light.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`)
    ctx.fillStyle = light
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  return true
}
