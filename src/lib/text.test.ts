import { expect, test } from 'vitest'
import { keepRange, plainText } from './text.ts'

test('keepRange joins a dash to the numbers around it and keeps other spaces', () => {
  expect(keepRange('$4000–5000')).toBe('$4000⁠–⁠5000')
  expect(keepRange('від 3000 - 4500 USD')).toBe('від 3000⁠-⁠4500 USD')
  expect(keepRange('$5000')).toBe('$5000')
  expect(keepRange('$4000 - $5000')).toBe('$4000⁠-⁠$5000')
})

test('keepRange leaves a dash that is not between amounts alone', () => {
  expect(keepRange('Kyiv — remote')).toBe('Kyiv — remote')
  expect(keepRange('від 3000 USD - за домовленістю')).toBe('від 3000 USD - за домовленістю')
})

test('plainText drops Markdown marks and turns list dashes into bullets', () => {
  expect(plainText('## Done\n- **Djinni:** nothing\n* `DOU` __feed__')).toBe('Done\n• Djinni: nothing\n• DOU feed')
  expect(plainText('A - B, 5 * 3')).toBe('A - B, 5 * 3')
  // The blank line before a list stays.
  expect(plainText('Found two:\n\n- Djinni\n  - DOU')).toBe('Found two:\n\n• Djinni\n• DOU')
})

test('plainText turns links into their text and drops bare citations in brackets', () => {
  expect(plainText('Почни з LITSLINK. ([djinni.co](https://djinni.co/jobs/852218-full-stack/)) Далі DOU.')).toBe(
    'Почни з LITSLINK. Далі DOU.',
  )
  expect(plainText('See [the DOU feed](https://jobs.dou.ua/feeds/?search=React) first.')).toBe('See the DOU feed first.')
  // Ordinary brackets stay.
  expect(plainText('Kyiv (hybrid), React (Node.js), see djinni.co')).toBe('Kyiv (hybrid), React (Node.js), see djinni.co')
})
