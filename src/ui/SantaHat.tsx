import css from './SantaHat.module.css'

// Seasonal: a Santa hat on the first letter of the hero heading. To remove after the holidays,
// delete this file, its CSS and the single <SantaHat /> in App.tsx.
// Purely decorative, so it is hidden from screen readers and adds no text to the heading.
// Two HTML boxes move, one per animation: see the CSS for why it is neither the <svg> nor a single box.
export function SantaHat() {
  return (
    <span className={css.hat} aria-hidden="true">
      <span>
        <svg viewBox="0 0 64 52" aria-hidden="true">
          <path fill="#e23d3d" d="M9 40C9 22 19 7 32 7c12 0 22 8 26 21l-6 3c-2-6-5-9-9-10 2 6 3 12 3 19Z" />
          <path fill="#b32a31" d="M43 21c4 1 7 4 9 10l-5 2c-1-5-2-9-4-12Z" />
          <rect fill="#fff8f0" stroke="var(--ink)" strokeWidth="1.5" x="4" y="37" width="46" height="11" rx="5.5" />
          <circle fill="#fff8f0" cx="56" cy="32" r="6" />
        </svg>
      </span>
    </span>
  )
}
