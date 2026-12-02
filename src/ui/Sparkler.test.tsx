import { render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

test('decorative: hidden from screen readers, takes the caller class', async () => {
  const { Sparkler } = await import('./Sparkler.tsx')
  const { container, unmount } = render(<Sparkler className="tip" />)
  const el = container.firstElementChild as Element
  expect(el.getAttribute('aria-hidden')).toBe('true')
  expect(el.classList.contains('tip')).toBe(true)
  unmount()
})

test('pauses off screen, resumes on screen, stops watching on unmount', async () => {
  let report: IntersectionObserverCallback = () => {}
  const observe = vi.fn()
  const unobserve = vi.fn()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        report = callback
      }
      observe = observe
      unobserve = unobserve
    },
  )
  vi.resetModules()
  const { Sparkler } = await import('./Sparkler.tsx')
  const { container, unmount } = render(<Sparkler />)
  const el = container.firstElementChild as Element
  expect(observe).toHaveBeenCalledWith(el)

  const seen = (isIntersecting: boolean) =>
    report([{ target: el, isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver)
  seen(false)
  expect(el.hasAttribute('data-paused')).toBe(true)
  seen(true)
  expect(el.hasAttribute('data-paused')).toBe(false)

  unmount()
  expect(unobserve).toHaveBeenCalledWith(el)
})
