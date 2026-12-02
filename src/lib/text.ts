// Glues a range dash to its neighbours with word joiners (U+2060), so "$4000–5000" never wraps at the dash.
// Spaces still wrap, so a long salary line breaks between words instead of overflowing.
export const keepRange = (value: string) => value.replace(/\s*([–—-])\s*/g, (_, dash) => `⁠${dash}⁠`)

// Model text is shown as plain text: drop the Markdown marks it sometimes writes anyway.
// A citation in brackets, "([djinni.co](https://…))" as OpenAI writes them, is dropped; other links become their text.
export const plainText = (value: string) =>
  value
    .replace(/\s*\(\[[^\]\n]*\]\([^)\s]*\)\)/g, '')
    .replace(/\[([^\]\n]*)\]\([^)\s]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
