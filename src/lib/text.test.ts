import { expect, test } from 'vitest'
import { keepRange } from './text.ts'

test('keepRange joins a dash to the numbers around it and keeps other spaces', () => {
  expect(keepRange('$4000–5000')).toBe('$4000⁠–⁠5000')
  expect(keepRange('від 3000 - 4500 USD')).toBe('від 3000⁠-⁠4500 USD')
  expect(keepRange('$5000')).toBe('$5000')
})
