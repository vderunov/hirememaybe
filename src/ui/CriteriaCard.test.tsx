import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Criteria, Profile } from '../criteria.ts'
import { uk } from '../locales/uk.ts'
import { apiError, json, message, mockApi, text } from '../test/api.ts'
import { CriteriaCard } from './CriteriaCard.tsx'

afterEach(() => {
  vi.doUnmock('../providers/anthropic/index.ts')
})

const base = (patch: Partial<Criteria> = {}): Criteria => ({
  modes: ['keywords', 'resume'],
  keywords: [],
  prompt: '',
  profile: null,
  ...patch,
})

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
  sources: ['resume'],
}

function setup(initial: Criteria = base(), apiKey = 'sk-ant-x') {
  const changes: Partial<Criteria>[] = []
  const onKeyWorks = vi.fn()
  let state = initial
  function Harness() {
    const [criteria, setCriteria] = useState(initial)
    return (
      <CriteriaCard
        criteria={criteria}
        hasKey={apiKey !== ''}
        getKey={() => apiKey}
        model="claude-sonnet-5-5"
        onKeyWorks={onKeyWorks}
        onChange={patch => {
          changes.push(patch)
          state = { ...state, ...patch }
          setCriteria(state)
        }}
      />
    )
  }
  render(<Harness />)
  return { changes, state: () => state, onKeyWorks }
}

const modes = () => within(screen.getByRole('group', { name: uk.criteria.modesLabel }))
const mode = (label: string) => modes().getByRole('button', { name: label })
const pdf = (name = 'cv.pdf') => new File(['%PDF-1.4 resume'], name, { type: 'application/pdf' })
const profileReply = (p: Omit<Profile, 'sources'>) => json(message([text(JSON.stringify(p))]))
const { sources: _, ...profileData } = profile
// Facts from a resume and LinkedIn are mixed in one profile, so a new document merges into it.
const mixed: Profile = { ...profile, sources: ['resume', 'linkedin'] }

test('mode toggles add and remove modes but keep at least one', async () => {
  const { state } = setup(base({ modes: ['keywords'] }))
  expect(mode(uk.modes.keywords).getAttribute('aria-pressed')).toBe('true')
  expect(mode(uk.modes.keywords).getAttribute('aria-disabled')).toBe('true')
  // Says why it does nothing.
  expect(document.getElementById(mode(uk.modes.keywords).getAttribute('aria-describedby')!)?.textContent).toBe(
    uk.criteria.keepOneMode,
  )
  await userEvent.click(mode(uk.modes.keywords))
  expect(state().modes).toEqual(['keywords'])
  await userEvent.click(mode(uk.modes.prompt))
  expect(mode(uk.modes.keywords).getAttribute('aria-disabled')).toBe('false')
  expect(mode(uk.modes.keywords).getAttribute('aria-describedby')).toBeNull()
  expect(state().modes).toEqual(['keywords', 'prompt'])
  expect(screen.getByLabelText(uk.criteria.prompt)).toBeTruthy()
  await userEvent.click(mode(uk.modes.keywords))
  expect(state().modes).toEqual(['prompt'])
  expect(screen.queryByLabelText(uk.criteria.keywords)).toBeNull()
})

test('keywords: chips and presets (case-insensitive, hidden once used)', async () => {
  const { state } = setup(base({ modes: ['keywords'], keywords: ['react'] }))
  expect(screen.queryByRole('button', { name: '+ React' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: '+ QA' }))
  expect(state().keywords).toEqual(['react', 'QA'])
  expect(screen.queryByRole('button', { name: '+ QA' })).toBeNull()
  expect(document.activeElement).toBe(screen.getByLabelText(uk.criteria.keywords))
  await userEvent.type(screen.getByLabelText(uk.criteria.keywords), 'Senior{Enter}')
  expect(state().keywords).toEqual(['react', 'QA', 'Senior'])
})

test('presets cover design, marketing and analytics roles, each as one keyword', async () => {
  const { state } = setup()
  for (const role of ['Product Designer', 'Performance Marketing', 'SMM', 'Data Analyst', 'BI Analyst'])
    expect(screen.getByRole('button', { name: `+ ${role}` })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: '+ Data Analyst' }))
  expect(state().keywords).toContain('Data Analyst')
})

test('presets are not offered at the keyword limit', async () => {
  const twenty = Array.from({ length: 20 }, (_, i) => `k${i}`)
  setup(base({ modes: ['keywords'], keywords: twenty.slice(1) }))
  await userEvent.click(screen.getByRole('button', { name: '+ QA' }))
  expect(screen.queryByRole('button', { name: /^\+ / })).toBeNull()
})

test('a broad keyword offers narrower roles; picking one replaces it in place', async () => {
  const { state } = setup(base({ modes: ['keywords'], keywords: ['Senior', ' analyst ', 'SQL', 'Data Analyst'] }))
  expect(screen.getByText(uk.criteria.broad(' analyst '), { exact: false })).toBeTruthy()
  // A role already chosen is not offered again.
  expect(screen.queryByRole('button', { name: uk.criteria.replaceWith(' analyst ', 'Data Analyst') })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: uk.criteria.replaceWith(' analyst ', 'BI Analyst') }))
  expect(state().keywords).toEqual(['Senior', 'BI Analyst', 'SQL', 'Data Analyst'])
  // The broad word is gone, and so is the hint.
  expect(screen.queryByText(uk.criteria.broad(' analyst '), { exact: false })).toBeNull()
  expect(document.activeElement).toBe(screen.getByLabelText(uk.criteria.keywords))
})

test('no hint for a role the boards have a category for, or a narrow keyword', () => {
  setup(base({ modes: ['keywords'], keywords: ['HR', 'QA', 'React', 'Product Manager'] }))
  expect(document.querySelector('[class*=broad]')).toBeNull()
})

test('free-text prompt', async () => {
  const { state } = setup(base({ modes: ['prompt'] }))
  const box = screen.getByLabelText(uk.criteria.prompt) as HTMLTextAreaElement
  expect(box.placeholder).toBe(uk.criteria.promptPlaceholder)
  await userEvent.type(box, 'React')
  expect(state().prompt).toBe('React')
})

test('without a key: the drop zones say so, and document inputs are disabled', () => {
  setup(base({ modes: ['resume', 'linkedin'] }), '')
  expect(screen.getAllByText(uk.pdf.needKey)).toHaveLength(2)
  const inputs = [...document.querySelectorAll('input[type=file]')] as HTMLInputElement[]
  expect(inputs.every(i => i.disabled)).toBe(true)
})

test('no key hint when only keywords are used', () => {
  setup(base({ modes: ['keywords'] }), '')
  expect(screen.queryByText(uk.pdf.needKey)).toBeNull()
})

test('resume upload builds the profile; the next resume replaces a profile built only from a resume', async () => {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  const devops = { ...profileData, title: 'DevOps Engineer', years: 4, skills: ['Terraform', 'Kubernetes'], highlights: ['CKA'] }
  const { requests } = mockApi(async () => {
    await gate
    return profileReply(profileData)
  }, profileReply(devops))
  const { state } = setup()
  expect(screen.getByText(uk.criteria.resumeDrop)).toBeTruthy()
  expect(screen.getByText(uk.criteria.resumeNote)).toBeTruthy()

  await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, pdf())
  expect(await screen.findByText(uk.pdf.reading, { selector: '[role=status]' })).toBeTruthy()
  release()

  expect(await screen.findByText(uk.profile.badge)).toBeTruthy()
  expect(state().profile).toEqual(profile)
  expect(screen.getByText(uk.criteria.resumeNew)).toBeTruthy()
  const doc = (requests[0].body.messages as { content: { type: string; source: { data: string } }[] }[])[0].content[0]
  expect(doc.type).toBe('document')
  expect(atob(doc.source.data)).toBe('%PDF-1.4 resume')

  // Nothing of the old profile is sent, so none of it can be merged back.
  await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, pdf('cv2.pdf'))
  expect(await screen.findByText(uk.criteria.profileReplaced(uk.criteria.fromSource.resume))).toBeTruthy()
  const ask = (requests[1].body.messages as { content: { text: string }[] }[])[0].content[1].text
  expect(ask).not.toContain('Previous profile')
  expect(ask).not.toContain('Frontend Developer')
  expect(state().profile).toEqual({ ...devops, sources: ['resume'] })

  // "Your edits are gone" no longer holds once the new profile is edited, nor after it is removed.
  const replaced = uk.criteria.profileReplaced(uk.criteria.fromSource.resume)
  await userEvent.click(screen.getByRole('button', { name: uk.profile.edit }))
  await userEvent.click(screen.getByRole('button', { name: uk.profile.save }))
  expect(screen.queryByText(replaced)).toBeNull()
})

test('removing the profile clears the note about it', async () => {
  mockApi(profileReply(profileData))
  setup()
  await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, pdf())
  expect(await screen.findByText(uk.criteria.resumeNew)).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: uk.profile.remove }))
  await userEvent.click(screen.getByRole('button', { name: `${uk.profile.sure} ${uk.profile.sureHint}` }))
  expect(screen.queryByText(uk.criteria.resumeNew)).toBeNull()
})

test('a resume merges into a profile that has LinkedIn in it', async () => {
  const { requests } = mockApi(profileReply(profileData))
  setup(base({ modes: ['resume'], profile: mixed }))
  await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, pdf())
  expect(await screen.findByText(uk.criteria.profileUpdated(uk.criteria.fromSource.resume, 0))).toBeTruthy()
  expect((requests[0].body.messages as { content: { text: string }[] }[])[0].content[1].text).toMatch(/^Previous profile/)
})

test('while a document is read, the profile cannot be edited or removed; while it is edited, no read starts', async () => {
  let release!: () => void
  const gate = new Promise<void>(r => (release = r))
  mockApi(async () => {
    await gate
    return profileReply({ ...profileData, skills: ['React', 'TypeScript', 'Go'] })
  })
  const { state } = setup(base({ profile: mixed }))
  const edit = () => screen.getByRole('button', { name: uk.profile.edit }) as HTMLButtonElement
  const drop = () => screen.getByLabelText(uk.criteria.resumeNew, { exact: false }) as HTMLInputElement

  // An open form would be overwritten by the read, or overwrite it on save.
  await userEvent.click(edit())
  expect(drop().getAttribute('aria-disabled')).toBe('true')
  await userEvent.click(screen.getByRole('button', { name: uk.profile.cancel }))
  expect(drop().getAttribute('aria-disabled')).toBe('false')

  await userEvent.upload(drop(), pdf())
  expect(await screen.findByText(uk.pdf.reading, { selector: '[role=status]' })).toBeTruthy()
  expect(edit().disabled).toBe(true)
  expect((screen.getByRole('button', { name: uk.profile.remove }) as HTMLButtonElement).disabled).toBe(true)
  release()

  expect(await screen.findByText(uk.criteria.profileUpdated(uk.criteria.fromSource.resume, 1))).toBeTruthy()
  expect(state().profile?.skills).toEqual(['React', 'TypeScript', 'Go'])
  expect(edit().disabled).toBe(false)
})

test('profile card: edit and remove', async () => {
  const { state } = setup(base({ profile }))
  await userEvent.click(screen.getByRole('button', { name: uk.profile.edit }))
  const title = screen.getByLabelText(uk.profile.title)
  expect(document.activeElement).toBe(title)
  await userEvent.clear(title)
  await userEvent.type(title, 'Lead Frontend')
  await userEvent.click(screen.getByRole('button', { name: uk.profile.save }))
  expect(state().profile?.title).toBe('Lead Frontend')
  expect(screen.getByText(/Lead Frontend/).textContent).toBe(
    `Senior · Lead Frontend · ${uk.profile.years(6)} · Київ · English B2`,
  )
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: uk.profile.edit })))
  await userEvent.click(screen.getByRole('button', { name: uk.profile.remove }))
  expect(state().profile).not.toBeNull()
  await userEvent.click(screen.getByRole('button', { name: `${uk.profile.sure} ${uk.profile.sureHint}` }))
  expect(state().profile).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: uk.criteria.title }))
})

test('profile is hidden when neither resume nor LinkedIn mode is on', () => {
  setup(base({ modes: ['keywords'], profile }))
  expect(screen.queryByText(uk.profile.badge)).toBeNull()
})

test('API error while reading a document is shown', async () => {
  mockApi(apiError(402, 'billing_error'))
  const { state } = setup()
  await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, pdf())
  expect((await screen.findByRole('alert')).textContent).toBe(uk.errors.payment('Claude Console'))
  expect(state().profile).toBeNull()
})

test('a non-PDF file is rejected before any request, with the error under the resume', async () => {
  const { fetchMock } = mockApi(profileReply(profileData))
  setup(base({ modes: ['resume', 'prompt'] }))
  await userEvent.upload(
    document.querySelector('input[type=file]') as HTMLInputElement,
    new File(['hello'], 'cv.pdf', { type: 'application/pdf' }),
  )
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe(uk.pdf.notPdf)
  expect(fetchMock).not.toHaveBeenCalled()
  // Next to the drop zone it is about, not after the request field below it.
  const request = screen.getByLabelText(uk.criteria.prompt)
  expect(alert.compareDocumentPosition(request) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('an error with the LinkedIn PDF is shown under LinkedIn, not under the resume', async () => {
  mockApi(profileReply(profileData))
  setup(base({ modes: ['resume', 'linkedin'] }))
  const [resume, linkedin] = document.querySelectorAll('input[type=file]')
  await userEvent.upload(linkedin as HTMLInputElement, new File(['hello'], 'Profile.pdf', { type: 'application/pdf' }))
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe(uk.pdf.notPdf)
  expect(resume.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(linkedin.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('module load failure is shown', async () => {
  vi.doMock('../providers/anthropic/index.ts', () => {
    throw new Error('chunk failed')
  })
  setup()
  await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, pdf())
  expect((await screen.findByRole('alert')).textContent).toBe(uk.moduleFailed)
  expect(screen.queryByText(uk.pdf.reading)).toBeNull()
})

test('LinkedIn: pasted text becomes the profile', async () => {
  const { requests } = mockApi(profileReply({ ...profileData, title: 'From LinkedIn' }))
  const { state } = setup(base({ modes: ['linkedin'] }))
  await userEvent.click(screen.getByRole('button', { name: uk.linkedin.tabPaste }))
  await userEvent.click(screen.getByLabelText(uk.linkedin.pasteLabel))
  await userEvent.paste('x'.repeat(250))
  await userEvent.click(screen.getByRole('button', { name: uk.linkedin.read }))
  expect(await screen.findByText(uk.profile.badge)).toBeTruthy()
  expect(state().profile).toMatchObject({ title: 'From LinkedIn', sources: ['linkedin'] })
  const doc = (requests[0].body.messages as { content: { source: { type: string } }[] }[])[0].content[0]
  expect(doc.source.type).toBe('text')
})

test('after a read, a clear "done" message says what happened and the profile card flashes', async () => {
  mockApi(profileReply(profileData), profileReply({ ...profileData, skills: ['React', 'Docker', 'Go'] }))
  const { onKeyWorks } = setup(base({ modes: ['resume', 'linkedin'] }))

  await userEvent.upload(document.querySelectorAll('input[type=file]')[0] as HTMLInputElement, pdf())
  expect(await screen.findByText(uk.criteria.profileCreated(uk.criteria.fromSource.resume))).toBeTruthy()
  // A read proves the key works.
  expect(onKeyWorks).toHaveBeenCalledOnce()
  expect(screen.getByText(uk.criteria.profileCreated(uk.criteria.fromSource.resume)).getAttribute('role')).toBe('status')
  expect(screen.getByText(uk.profile.badge).closest('[data-fresh]')?.getAttribute('data-fresh')).toBe('true')

  // LinkedIn PDF merges in: the message moves to the LinkedIn block and counts the new skills.
  await userEvent.upload(document.querySelectorAll('input[type=file]')[1] as HTMLInputElement, pdf('Profile.pdf'))
  expect(await screen.findByText(uk.criteria.profileUpdated(uk.criteria.fromSource.linkedin, 2))).toBeTruthy()
  expect(screen.queryByText(uk.criteria.profileCreated(uk.criteria.fromSource.resume))).toBeNull()
  expect(screen.getByText(uk.linkedin.pdfDropAgain)).toBeTruthy()
})

test('a failed read clears the previous "done" message', async () => {
  mockApi(profileReply(profileData), apiError(401, 'authentication_error'))
  setup()
  await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, pdf())
  expect(await screen.findByText(uk.criteria.profileCreated(uk.criteria.fromSource.resume))).toBeTruthy()
  await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, pdf('again.pdf'))
  expect(await screen.findByText(uk.errors.auth)).toBeTruthy()
  expect(screen.queryByText(uk.criteria.profileCreated(uk.criteria.fromSource.resume))).toBeNull()
})

test('a rejected file clears the previous "done" message', async () => {
  mockApi(profileReply(profileData))
  setup()
  await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, pdf())
  expect(await screen.findByText(uk.criteria.profileCreated(uk.criteria.fromSource.resume))).toBeTruthy()
  await userEvent.upload(
    document.querySelector('input[type=file]') as HTMLInputElement,
    new File(['hello'], 'notes.pdf', { type: 'application/pdf' }),
  )
  expect((await screen.findByRole('alert')).textContent).toBe(uk.pdf.notPdf)
  expect(screen.queryByText(uk.criteria.profileCreated(uk.criteria.fromSource.resume))).toBeNull()
})

test('LinkedIn: pasted text is kept when LinkedIn mode is turned off and on', async () => {
  setup(base({ modes: ['keywords', 'linkedin'] }))
  await userEvent.click(screen.getByRole('button', { name: uk.linkedin.tabPaste }))
  await userEvent.click(screen.getByLabelText(uk.linkedin.pasteLabel))
  await userEvent.paste('my LinkedIn profile')
  await userEvent.click(mode(uk.modes.linkedin))
  expect(screen.queryByLabelText(uk.linkedin.pasteLabel)).toBeNull()
  await userEvent.click(mode(uk.modes.linkedin))
  await userEvent.click(screen.getByRole('button', { name: uk.linkedin.tabPaste }))
  expect((screen.getByLabelText(uk.linkedin.pasteLabel) as HTMLTextAreaElement).value).toBe('my LinkedIn profile')
})

test('updating with nothing new says so', async () => {
  mockApi(profileReply(profileData))
  setup(base({ modes: ['resume'], profile: mixed }))
  await userEvent.upload(document.querySelector('input[type=file]') as HTMLInputElement, pdf())
  expect(await screen.findByText(uk.criteria.profileUpdated(uk.criteria.fromSource.resume, 0))).toBeTruthy()
})

test('keywords past the fourth are muted and explained as left out of the site search', async () => {
  setup(base({ keywords: ['React', 'Frontend', 'TypeScript', 'Senior'] }))
  const hint = uk.criteria.keywordsSearchFirst(4)
  expect(screen.queryByText(hint)).toBeNull()
  expect(document.querySelector('[data-rest]')).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: '+ Remote' }))
  expect(screen.getByText(hint)).toBeTruthy()
  const rest = document.querySelectorAll('[data-rest]')
  expect(rest).toHaveLength(1)
  expect(rest[0].textContent).toContain('Remote')
  expect(rest[0].getAttribute('title')).toBe(uk.criteria.keywordRest)
})
