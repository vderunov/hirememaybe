import { expect, test } from 'vitest'
import type { Profile } from '../criteria.ts'
import { PROFILE_SCHEMA, PROFILE_SYSTEM, profileFromText } from './profile.ts'

const base: Profile = {
  title: 'Data Analyst',
  seniority: 'middle',
  years: 3,
  skills: ['SQL'],
  languages: ['English B2'],
  location: 'Kharkiv',
  salary: null,
  summary: 'Analyst.',
  highlights: [],
  sources: ['resume'],
}

test('a merge does not bring back a fact the model only reworded; a fact it dropped comes back', () => {
  const previous = {
    ...base,
    highlights: ['Product analytics, e-commerce and gaming', 'A/B tests', 'ETL in Python', 'Excel modeling', 'Classes'],
  }
  const reply = {
    ...base,
    highlights: ['Product analytics in gaming and e-commerce', 'A/B test design', 'Python ETL and reporting automation', 'Class'],
  }
  const merged = profileFromText(JSON.stringify(reply), { source: 'linkedin', text: 'x' }, previous)
  expect(merged.ok && merged.profile.highlights).toEqual([...reply.highlights, 'Excel modeling'])
  expect(merged.ok && merged.profile.sources).toEqual(['resume', 'linkedin'])
})

test('the prompt says how to set the level and that reworded highlights are duplicates', () => {
  expect(PROFILE_SCHEMA.properties.seniority.description).toContain('2-4 middle')
  expect(PROFILE_SCHEMA.properties.seniority.description).toContain('A past "Junior" job title does not make')
  expect(PROFILE_SYSTEM).toContain('state the same fact in other words')
})
