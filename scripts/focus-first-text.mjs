// Hit an actual content glyph: editor-root padding may place native input outside
// its textblock, which must never be mistaken for accepted model input.
export async function focusFirstText(page, code = false) {
  const target = page
    .locator(
      code
        ? '.document-panel:not([hidden]) .ProseMirror pre'
        : '.document-panel:not([hidden]) .ProseMirror p',
    )
    .first()
  const point = await target.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const text = walker.nextNode()
    if (!text?.textContent) throw new Error('Missing content text')
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 1)
    const rect = range.getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  })
  await page.mouse.click(point.x, point.y)
}
