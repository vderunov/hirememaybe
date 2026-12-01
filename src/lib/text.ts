// Glues a range dash to its neighbours with word joiners (U+2060), so "$4000–5000" never wraps at the dash.
// Spaces still wrap, so a long salary line breaks between words instead of overflowing.
export const keepRange = (value: string) => value.replace(/\s*([–—-])\s*/g, (_, dash) => `⁠${dash}⁠`)

// Model text is shown as plain text: drop the Markdown marks it sometimes writes anyway.
export const plainText = (value: string) =>
  value
    .replace(/\*\*|__|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
