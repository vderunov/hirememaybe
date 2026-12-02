import css from './Sparkler.module.css'

// From this match score up a job gets the sparkler.
export const HOT_MATCH = 85

const SPARKS = [1, 2, 3, 4, 5, 6, 7, 8]

// One observer for every sparkler: off screen the sparks are switched off, so a long list costs nothing.
const watcher =
  typeof IntersectionObserver === 'undefined'
    ? undefined
    : new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) target.toggleAttribute('data-paused', !isIntersecting)
      })

// A ref callback: starts watching on mount, stops on unmount.
const watch = (el: HTMLSpanElement) => {
  watcher?.observe(el)
  return () => watcher?.unobserve(el)
}

// Purely decorative: the score itself is always in the text next to it.
export function Sparkler({ className = '' }: { className?: string }) {
  return (
    <span ref={watch} className={`${css.sparkler} ${className}`} aria-hidden="true">
      {SPARKS.map(n => (
        <i key={n} />
      ))}
    </span>
  )
}
