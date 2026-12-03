// Glues a range dash to its neighbours with word joiners (U+2060), so "$4000–5000" never wraps at the dash.
// Only a dash between amounts: "Kyiv — remote" keeps its spaces. Spaces still wrap, so a long salary line
// breaks between words instead of overflowing.
export const keepRange = (value: string) => value.replace(/([\d$€₴])\s*([–—-])\s*(?=[\d$€₴])/g, '$1⁠$2⁠')

// Model text is shown as plain text: drop the Markdown marks it sometimes writes anyway.
// A citation in brackets, "([djinni.co](https://…))" as OpenAI writes them, is dropped; other links become their text.
// So is a citation OpenAI writes in private-use characters, "\uE200cite\uE202turn1view4\uE201": without the
// characters, which no font draws, it shows as "citeturn1view4". One a cut text left open goes to the end.
export const plainText = (value: string) =>
  value
    .replace(/[ \t]*\uE200[^\uE201]*(\uE201|$)/g, '')
    .replace(/[\uE000-\uF8FF]/g, '')
    .replace(/\s*\(\[[^\]\n]*\]\([^)\s]*\)\)/g, '')
    .replace(/\[([^\]\n]*)\]\([^)\s]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/^#{1,6}\s+/gm, '')
    // [ \t], not \s: \s would match a blank line before the list and swallow it.
    .replace(/^[ \t]*[-*]\s+/gm, '• ')
