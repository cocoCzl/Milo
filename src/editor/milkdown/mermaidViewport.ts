// Mermaid's incremental flowchart measurement can disagree with the complete
// serialized SVG in WebView2. Measure that complete snapshot, and only repair
// a viewport that actually excludes its contents. Other diagram types and
// already-correct output are returned byte-for-byte unchanged.
export function repairFlowchartViewport(svg: string): string {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  if (
    parsed.namespaceURI !== 'http://www.w3.org/2000/svg' ||
    !parsed.matches('svg.flowchart') ||
    parsed.querySelector('foreignObject,svg,image,use,script')
  )
    return svg
  const host = document.createElement('div')
  const root = document.importNode(parsed, true) as unknown as SVGSVGElement
  host.append(root)
  Object.assign(host.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    right: '0',
    visibility: 'hidden',
    pointerEvents: 'none',
  })
  document.body.append(host)
  try {
    root.getBoundingClientRect() // Layout the complete transform tree, not a timer.
    const bounds = root.getBBox()
    const box = root
      .getAttribute('viewBox')
      ?.trim()
      .split(/[\s,]+/)
      .map(Number)
    if (
      !box ||
      box.length !== 4 ||
      !box.every(Number.isFinite) ||
      ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
      bounds.width <= 0 ||
      bounds.height <= 0
    )
      return svg
    const [x, y, width, height] = box
    if (
      bounds.x >= x &&
      bounds.y >= y &&
      bounds.x + bounds.width <= x + width &&
      bounds.y + bounds.height <= y + height
    )
      return svg
    // Matches the explicit flowchart.diagramPadding supplied to Mermaid.
    const paddedWidth = bounds.width + 16,
      paddedHeight = bounds.height + 16
    root.setAttribute('viewBox', `${bounds.x - 8} ${bounds.y - 8} ${paddedWidth} ${paddedHeight}`)
    if (root.getAttribute('width') === '100%') root.style.maxWidth = `${paddedWidth}px`
    else {
      root.setAttribute('width', String(paddedWidth))
      root.setAttribute('height', String(paddedHeight))
    }
    return root.outerHTML
  } finally {
    host.remove()
  }
}
