import { expect, test } from 'vitest'
import { providerFor } from './load.ts'

test('the model picks the provider; an unknown model gets the default one', async () => {
  const claude = await providerFor('claude-opus-5-5')
  const openai = await providerFor('gpt-6.2-sol')
  expect(openai).not.toBe(claude)
  expect(await providerFor('mystery-model')).toBe(claude)
  for (const provider of [claude, openai])
    expect(Object.keys(provider).sort()).toEqual(['checkFit', 'checkKey', 'extractProfile', 'resolveCompanies', 'runSearch'])
})
