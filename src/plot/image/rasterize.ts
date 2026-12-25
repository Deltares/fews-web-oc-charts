function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('The browser could not load the SVG of the plot image.'))
    image.src = url
  })
}

/** Runs `draw` with the SVG as an image, from whichever kind of URL the page allows. */
async function withSvgImage(svg: string, draw: (image: HTMLImageElement) => void) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const image = await loadImage(url).catch(() =>
      loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`),
    )
    draw(image)
  } catch (cause) {
    throw new Error(
      'Cannot draw the plot image. If the page has a Content-Security-Policy, its img-src must ' +
        'allow blob: or data:.',
      { cause },
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Browsers limit the size of a canvas, and draw nothing beyond that limit instead of failing. So
 * this draws a pixel and looks whether it is there.
 */
function canDraw(context: CanvasRenderingContext2D, width: number, height: number) {
  try {
    context.fillStyle = '#000'
    context.fillRect(width - 1, height - 1, 1, 1)
    const drawn = context.getImageData(width - 1, height - 1, 1, 1).data[3] > 0
    context.clearRect(0, 0, width, height)
    return drawn
  } catch {
    return false
  }
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

/** Draws a standalone SVG into a PNG of the given number of pixels. */
export async function rasterize(svg: string, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  const tooLarge = `The browser cannot make a plot image of ${width} × ${height} pixels.`
  if (!context || !canDraw(context, width, height)) throw new RangeError(tooLarge)
  await withSvgImage(svg, (image) => context.drawImage(image, 0, 0, width, height))
  const blob = await canvasBlob(canvas)
  // Frees the memory now, instead of at some later garbage collection.
  canvas.width = 0
  canvas.height = 0
  if (!blob) throw new RangeError(tooLarge)
  return blob
}
