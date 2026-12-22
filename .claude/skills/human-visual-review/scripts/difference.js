// Use decoded same-origin or data URL screenshots. Draw over either original.
window.compareScreenshots = function (left, right) {
  const width = left.naturalWidth
  const height = left.naturalHeight
  if (!width || !height || width !== right.naturalWidth || height !== right.naturalHeight) {
    throw Error('Expected two loaded images with matching dimensions')
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  function pixels(image) {
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(image, 0, 0)
    return ctx.getImageData(0, 0, width, height).data
  }
  const a = pixels(left)
  const b = pixels(right)
  const delta = new Uint8Array(width * height)
  for (let i = 0; i < delta.length; i++) {
    const j = 4 * i
    delta[i] = Math.max(Math.abs(a[j] - b[j]), Math.abs(a[j + 1] - b[j + 1]), Math.abs(a[j + 2] - b[j + 2]))
  }
  return function overlay(threshold = 18) {
    const mask = ctx.createImageData(width, height)
    for (let i = 0; i < delta.length; i++) {
      const d = delta[i] - threshold
      if (d < 0 || !delta[i]) continue
      mask.data.set([255, 15, 40, Math.min(205, 90 + 3 * d)], i * 4)
    }
    ctx.putImageData(mask, 0, 0)
    return canvas
  }
}
