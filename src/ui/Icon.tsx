// Small line icons that take the text colour. Decorative: the text next to them (visible or sr-only)
// carries the meaning, so they are hidden from screen readers.
const PATHS = {
  clock: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM8 4.5V8l2.5 1.5',
  search: 'M7 1.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM11 11l3.5 3.5',
  send: 'M14.5 1.5 7 9M14.5 1.5 10 14.5 7 9 1.5 6l13-4.5Z',
  lock: 'M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3 7h10v7.5H3V7Z',
  warning: 'M8 1.5 15 14H1L8 1.5ZM8 6v3.5M8 11.5v.5',
  check: 'M3 8.5 6.5 12 13 4.5',
  related: 'M2 6c2-2 4 2 6 0s4 2 6 0M2 10.5c2-2 4 2 6 0s4 2 6 0',
  plus: 'M8 3v10M3 8h10',
}

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ verticalAlign: '-0.125em', flex: 'none' }}
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
