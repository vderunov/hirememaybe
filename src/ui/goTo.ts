// A blocked run button takes the user to the card that unblocks it: scroll there and focus the control
// that fixes it. For sources that is the first board switch: turning a board back on is the usual fix.
export function goTo(step: string) {
  const card = document.querySelector(`[data-step="${step}"]`)
  const selector = step === 'sources' ? '[role="switch"]' : 'input:not([type="checkbox"], [type="file"]), textarea'
  const field = card?.querySelector<HTMLElement>(selector)
  card?.scrollIntoView({ block: 'center' })
  field?.focus({ preventScroll: true })
}
