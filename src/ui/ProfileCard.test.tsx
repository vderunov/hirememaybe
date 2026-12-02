import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import type { Profile } from '../criteria.ts'
import { uk } from '../locales/uk.ts'
import { ProfileCard } from './ProfileCard.tsx'

const profile: Profile = {
  title: 'Frontend Developer',
  seniority: 'senior',
  years: 6,
  skills: ['React', 'TypeScript'],
  languages: ['English B2'],
  location: 'Київ',
  salary: null,
  summary: 'Досвідчений розробник.',
  highlights: [],
  sources: ['resume', 'linkedin'],
}

function setup(p: Profile = profile) {
  const onChange = vi.fn()
  const onRemove = vi.fn()
  render(<ProfileCard profile={p} onChange={onChange} onRemove={onRemove} />)
  return { onChange, onRemove }
}

test('view: facts, sources, skills and summary', () => {
  setup()
  expect(screen.getByText(`Senior · Frontend Developer · ${uk.profile.years(6)} · Київ · English B2`)).toBeTruthy()
  expect(screen.getByText(`${uk.profile.from} ${uk.profile.sources.resume} + ${uk.profile.sources.linkedin}`)).toBeTruthy()
  expect(screen.getByText('React, TypeScript')).toBeTruthy()
  expect(screen.getByText(profile.summary)).toBeTruthy()
})

test('view: the salary follows the location; a blank one is saved as none', async () => {
  const { onChange } = setup({ ...profile, salary: 'від $3500' })
  expect(screen.getByText(`Senior · Frontend Developer · ${uk.profile.years(6)} · Київ · від $3500 · English B2`)).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: uk.profile.edit }))
  await userEvent.clear(screen.getByLabelText(uk.profile.salary))
  await userEvent.type(screen.getByLabelText(uk.profile.salary), '   ')
  await userEvent.click(screen.getByRole('button', { name: uk.profile.save }))
  expect(onChange).toHaveBeenCalledWith({ ...profile, salary: null })
})

test('view: unknown values are left out; zero years is shown', () => {
  const { container } = render(
    <ProfileCard
      profile={{
        ...profile,
        seniority: null,
        years: 0,
        location: null,
        languages: [],
        skills: [],
        summary: '',
        sources: ['resume'],
      }}
      onChange={vi.fn()}
      onRemove={vi.fn()}
    />,
  )
  expect(screen.getByText(`Frontend Developer · ${uk.profile.years(0)}`)).toBeTruthy()
  expect(container.querySelectorAll('p')).toHaveLength(1)
})

test('view: null years is left out', () => {
  setup({ ...profile, years: null, seniority: null, location: null, languages: [] })
  expect(screen.getByText('Frontend Developer')).toBeTruthy()
})

test('remove asks once more; leaving the button cancels', async () => {
  const { onRemove } = setup()
  await userEvent.click(screen.getByRole('button', { name: uk.profile.remove }))
  expect(onRemove).not.toHaveBeenCalled()
  // Focus moves away: the question is withdrawn and the next press asks again.
  await userEvent.tab()
  expect(screen.queryByText(uk.profile.sure, { exact: false })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: uk.profile.remove }))
  await userEvent.click(screen.getByRole('button', { name: `${uk.profile.sure} ${uk.profile.sureHint}` }))
  expect(onRemove).toHaveBeenCalledOnce()
})

test('the level is not repeated when the title already names it', () => {
  setup({ ...profile, title: 'Senior QA Automation Engineer' })
  expect(screen.getByText(`Senior QA Automation Engineer · ${uk.profile.years(6)} · Київ · English B2`)).toBeTruthy()
  // A word that only contains the level is not the level.
  setup({ ...profile, seniority: 'lead', title: 'Leading Engineer' })
  expect(screen.getByText(`Lead · Leading Engineer · ${uk.profile.years(6)} · Київ · English B2`)).toBeTruthy()
})

test('edit and save: trims, clears empty location and years, edits chips and summary', async () => {
  const { onChange } = setup()
  await userEvent.click(screen.getByRole('button', { name: uk.profile.edit }))

  const title = screen.getByLabelText(uk.profile.title)
  await userEvent.clear(title)
  await userEvent.type(title, '  Lead Frontend  ')
  await userEvent.selectOptions(screen.getByLabelText(uk.profile.seniority), 'lead')
  await userEvent.clear(screen.getByLabelText(uk.profile.yearsLabel))
  await userEvent.clear(screen.getByLabelText(uk.profile.location))
  await userEvent.type(screen.getByLabelText(uk.profile.location), '   ')
  await userEvent.type(screen.getByLabelText(uk.profile.skills), 'Next.js{Enter}')
  await userEvent.click(screen.getByRole('button', { name: uk.chip.remove('English B2') }))
  await userEvent.type(screen.getByLabelText(uk.profile.languages), 'English C1{Enter}')
  await userEvent.clear(screen.getByLabelText(uk.profile.summary))
  await userEvent.type(screen.getByLabelText(uk.profile.summary), 'Новий опис')
  await userEvent.type(screen.getByLabelText(uk.profile.salary), '  від $4000  ')
  await userEvent.click(screen.getByRole('button', { name: uk.profile.save }))

  expect(onChange).toHaveBeenCalledWith({
    ...profile,
    title: 'Lead Frontend',
    seniority: 'lead',
    years: null,
    location: null,
    salary: 'від $4000',
    skills: ['React', 'TypeScript', 'Next.js'],
    languages: ['English C1'],
    summary: 'Новий опис',
  })
  expect(screen.getByRole('button', { name: uk.profile.edit })).toBeTruthy()
})

test('a title of only spaces is refused with a message, not saved empty', async () => {
  const { onChange } = setup()
  await userEvent.click(screen.getByRole('button', { name: uk.profile.edit }))
  const title = screen.getByLabelText(uk.profile.title) as HTMLInputElement
  await userEvent.clear(title)
  await userEvent.type(title, '   ')
  await userEvent.click(screen.getByRole('button', { name: uk.profile.save }))
  expect(onChange).not.toHaveBeenCalled()
  expect(title.validationMessage).toBe(uk.profile.titleBlank)
  await userEvent.type(title, 'QA')
  await userEvent.click(screen.getByRole('button', { name: uk.profile.save }))
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ title: 'QA' }))
})

test('locked while a document is read: Edit and remove are disabled', () => {
  render(<ProfileCard profile={profile} locked onChange={vi.fn()} onRemove={vi.fn()} />)
  expect((screen.getByRole('button', { name: uk.profile.edit }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: uk.profile.remove }) as HTMLButtonElement).disabled).toBe(true)
})

test('edit: years as a number, seniority cleared, null location shown empty', async () => {
  const { onChange } = setup({ ...profile, location: null })
  await userEvent.click(screen.getByRole('button', { name: uk.profile.edit }))
  expect((screen.getByLabelText(uk.profile.location) as HTMLInputElement).value).toBe('')
  fireEvent.change(screen.getByLabelText(uk.profile.yearsLabel), { target: { value: '7' } })
  await userEvent.selectOptions(screen.getByLabelText(uk.profile.seniority), '')
  await userEvent.click(screen.getByRole('button', { name: uk.profile.save }))
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ years: 7, seniority: null, location: null }))
})

test('edit form starts from null seniority and years as empty fields', async () => {
  setup({ ...profile, seniority: null, years: null })
  await userEvent.click(screen.getByRole('button', { name: uk.profile.edit }))
  expect((screen.getByLabelText(uk.profile.seniority) as HTMLSelectElement).value).toBe('')
  expect((screen.getByLabelText(uk.profile.yearsLabel) as HTMLInputElement).value).toBe('')
})

test('cancel discards edits and returns focus to Edit; reopening starts from the saved profile', async () => {
  const { onChange } = setup()
  await userEvent.click(screen.getByRole('button', { name: uk.profile.edit }))
  await userEvent.type(screen.getByLabelText(uk.profile.title), ' XXX')
  await userEvent.click(screen.getByRole('button', { name: uk.profile.cancel }))
  expect(onChange).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: uk.profile.edit })))
  await userEvent.click(screen.getByRole('button', { name: uk.profile.edit }))
  expect((screen.getByLabelText(uk.profile.title) as HTMLInputElement).value).toBe('Frontend Developer')
  const form = screen.getByRole('button', { name: uk.profile.save }).closest('form')!
  expect(
    within(form)
      .getAllByRole('option')
      .map(o => o.textContent),
  ).toContain('principal')
})

test('facts from the experience: listed in the view, edited one per line', async () => {
  const { onChange } = setup({ ...profile, highlights: ['Fintech, 3 роки', 'Менторство'] })
  const list = screen.getByRole('list', { name: uk.profile.highlights })
  expect(
    within(list)
      .getAllByRole('listitem')
      .map(li => li.textContent),
  ).toEqual(['Fintech, 3 роки', 'Менторство'])

  await userEvent.click(screen.getByRole('button', { name: uk.profile.edit }))
  const facts = screen.getByLabelText(uk.profile.highlights) as HTMLTextAreaElement
  expect(facts.value).toBe('Fintech, 3 роки\nМенторство')
  expect(facts.getAttribute('aria-describedby')).toBe(screen.getByText(uk.profile.highlightsHint).id)
  // Commas stay inside a fact; blank and repeated lines go; each line and the list are capped.
  fireEvent.change(facts, {
    target: {
      value: `  Вища освіта, КПІ  \n\nМенторство\nМенторство\n${'x'.repeat(200)}\n${Array.from({ length: 30 }, (_, i) => `f${i}`).join('\n')}`,
    },
  })
  await userEvent.click(screen.getByRole('button', { name: uk.profile.save }))
  const { highlights } = onChange.mock.calls[0][0] as Profile
  expect(highlights.slice(0, 3)).toEqual(['Вища освіта, КПІ', 'Менторство', 'x'.repeat(120)])
  expect(highlights).toHaveLength(20)
})

test('no facts: no list in the view', () => {
  setup()
  expect(screen.queryByRole('list', { name: uk.profile.highlights })).toBeNull()
})
