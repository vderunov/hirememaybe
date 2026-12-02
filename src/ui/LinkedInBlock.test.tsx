import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { uk } from '../locales/uk.ts'
import { LinkedInBlock } from './LinkedInBlock.tsx'

function setup(over: Partial<Parameters<typeof LinkedInBlock>[0]> = {}) {
  const props = { busy: false, again: false, disabled: false, needKey: false, onInput: vi.fn(), onError: vi.fn(), ...over }
  const view = render(<LinkedInBlock {...props} />)
  return { props, ...view }
}

const openLink = () => screen.getByText(uk.linkedin.open).closest('a')!

test("one button opens the signed-in user's own profile; no URL to type", () => {
  setup()
  const a = openLink()
  expect(a.getAttribute('href')).toBe('https://www.linkedin.com/in/me/')
  expect(a.getAttribute('target')).toBe('_blank')
  expect(a.getAttribute('rel')).toBe('noopener noreferrer')
  expect(screen.queryByRole('textbox')).toBeNull()
})

test("PDF steps name LinkedIn's current menu: Resources → Save to PDF", () => {
  setup()
  expect(screen.getByText(uk.linkedin.resources).tagName).toBe('KBD')
  expect(screen.getByText(uk.linkedin.savePdf).tagName).toBe('KBD')
  expect(screen.getByText(uk.linkedin.press, { exact: false })).toBeTruthy()
})

test('PDF tab: steps and a drop zone that sends the PDF as a LinkedIn input', async () => {
  const { props, container } = setup()
  expect(screen.getByRole('button', { name: uk.linkedin.tabPdf }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('group', { name: uk.linkedin.tabsLabel })).toBeTruthy()
  expect(screen.getByText(uk.linkedin.pdfDrop)).toBeTruthy()
  const input = container.querySelector('input[type=file]') as HTMLInputElement
  await userEvent.setup({ applyAccept: false }).upload(input, new File(['%PDF-1.7'], 'Profile.pdf', { type: 'application/pdf' }))
  await waitFor(() =>
    expect(props.onInput).toHaveBeenCalledWith({ source: 'linkedin', pdf: Buffer.from('%PDF-1.7').toString('base64') }),
  )
})

test('paste tab: counter, minimum length, sends trimmed text', async () => {
  const onInput = vi.fn()
  render(<LinkedInBlock busy={false} again={false} disabled={false} needKey={false} onInput={onInput} onError={vi.fn()} />)
  await userEvent.click(screen.getByRole('button', { name: uk.linkedin.tabPaste }))
  expect(screen.getByRole('button', { name: uk.linkedin.tabPaste }).getAttribute('aria-pressed')).toBe('true')
  const area = screen.getByLabelText(uk.linkedin.pasteLabel)
  const read = screen.getByRole('button', { name: uk.linkedin.read }) as HTMLButtonElement
  expect(read.disabled).toBe(true)

  fireEvent.change(area, { target: { value: `  ${'x'.repeat(199)}  ` } })
  expect(read.disabled).toBe(true)
  const hint = document.getElementById(area.getAttribute('aria-describedby')!)!
  expect(hint.textContent).toContain(uk.linkedin.minChars(200))
  fireEvent.change(area, { target: { value: `  ${'x'.repeat(250)}  ` } })
  // Locale formatting inserts non-breaking spaces; compare digits only.
  const counter = area.parentElement!.querySelector('[class*=counter]')!
  expect(counter).toBe(hint)
  // Counts what is sent, like the minimum check: the spaces around are trimmed.
  expect(counter.textContent!.replace(/\s/g, '')).toBe('250/30000')
  expect(read.disabled).toBe(false)
  await userEvent.click(read)
  expect(onInput).toHaveBeenCalledWith({ source: 'linkedin', text: 'x'.repeat(250) })

  await userEvent.click(screen.getByRole('button', { name: uk.linkedin.tabPdf }))
  expect(screen.queryByLabelText(uk.linkedin.pasteLabel)).toBeNull()
})

test('paste tab while busy or disabled: the button stays focusable but does nothing; without a key it is disabled', async () => {
  const { rerender, props } = setup({ busy: true })
  await userEvent.click(screen.getByRole('button', { name: uk.linkedin.tabPaste }))
  fireEvent.change(screen.getByLabelText(uk.linkedin.pasteLabel), { target: { value: 'x'.repeat(300) } })
  const reading = screen.getByRole('button', { name: uk.linkedin.reading }) as HTMLButtonElement
  expect(reading.disabled).toBe(false)
  expect(reading.getAttribute('aria-disabled')).toBe('true')
  await userEvent.click(reading)
  rerender(<LinkedInBlock {...props} busy={false} disabled />)
  await userEvent.click(screen.getByRole('button', { name: uk.linkedin.read }))
  expect(props.onInput).not.toHaveBeenCalled()
  rerender(<LinkedInBlock {...props} busy={false} disabled needKey />)
  expect((screen.getByRole('button', { name: uk.linkedin.read }) as HTMLButtonElement).disabled).toBe(true)
})

test('pasted text survives the block being unmounted, as when LinkedIn mode is turned off and on', async () => {
  const { unmount } = setup()
  await userEvent.click(screen.getByRole('button', { name: uk.linkedin.tabPaste }))
  await userEvent.click(screen.getByLabelText(uk.linkedin.pasteLabel))
  await userEvent.paste('my profile')
  unmount()
  setup()
  await userEvent.click(screen.getByRole('button', { name: uk.linkedin.tabPaste }))
  expect((screen.getByLabelText(uk.linkedin.pasteLabel) as HTMLTextAreaElement).value).toBe('my profile')
})

test('blocked storage: the paste tab still works, the text just is not kept', async () => {
  for (const method of ['getItem', 'setItem'] as const)
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    })
  setup()
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: uk.linkedin.tabPaste }))
  const box = screen.getByRole('textbox')
  await user.type(box, 'abc')
  expect((box as HTMLTextAreaElement).value).toBe('abc')
})

test('after a LinkedIn PDF was read, the drop zone asks for a new version', () => {
  setup({ again: true })
  expect(screen.getByText(uk.linkedin.pdfDropAgain)).toBeTruthy()
  expect(screen.queryByText(uk.linkedin.pdfDrop)).toBeNull()
})

test("LinkedIn's own English menu labels are marked as English", () => {
  setup()
  expect(screen.getByText(uk.linkedin.resources).getAttribute('lang')).toBe('en')
  expect(screen.getByText(uk.linkedin.savePdf).getAttribute('lang')).toBe('en')
})
