import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { emptyUsage } from '../lib/cost.ts'
import { uk } from '../locales/uk.ts'
import { track } from '../spend.ts'
import { SpendPill } from './SpendPill.tsx'

const pill = () => screen.queryByRole('button', { name: new RegExp(uk.spend.label) })

test('stays hidden until something is spent', () => {
  render(<SpendPill />)
  expect(pill()).toBeNull()
  act(() => track({ ...emptyUsage(), input: 210_000 }, 'claude-sonnet-5-5'))
  expect(pill()!.textContent).toContain('≈ $0.42')
})

test('the pill toggles a popover with the start date, whose reset sets the counter to zero', () => {
  localStorage.setItem('hmm:v1:spend', JSON.stringify({ usd: 1.5, since: '2026-12-02T10:00:00Z' }))
  render(<SpendPill />)
  const pop = document.getElementById(pill()!.getAttribute('popovertarget')!)!
  expect(pop.getAttribute('popover')).toBe('auto')
  expect(pop.textContent).toContain('Витрачено з 2 груд.')
  // jsdom has no popover API, so it cannot open one: check the wiring, then use the content as it is.
  fireEvent.click(within(pop).getByText(uk.spend.reset))
  expect(pill()!.textContent).toContain('$0')
  expect(pill()!.textContent).not.toContain('≈')
})
