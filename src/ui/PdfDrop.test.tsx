import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, onTestFinished, test, vi } from 'vitest'
import { uk } from '../locales/uk.ts'
import { PdfDrop } from './PdfDrop.tsx'

const pdf = (body = '%PDF-1.4 resume') => new File([body], 'cv.pdf', { type: 'application/pdf' })

function setup(over: Partial<Parameters<typeof PdfDrop>[0]> = {}) {
  const props = { label: 'Drop resume', busy: false, disabled: false, needKey: false, onPdf: vi.fn(), onError: vi.fn(), ...over }
  const { container, rerender } = render(<PdfDrop {...props} />)
  const input = container.querySelector('input[type=file]') as HTMLInputElement
  const zone = container.querySelector('label') as HTMLLabelElement
  return { props, input, zone, rerender }
}

const user = userEvent.setup({ applyAccept: false })

test('shows the label and the hint; the file input accepts PDFs only', () => {
  const { input } = setup()
  expect(screen.getByText('Drop resume').tagName).toBe('STRONG')
  expect(screen.getByText(uk.pdf.orPick.trim(), { exact: false })).toBeTruthy()
  expect(input.accept).toBe('application/pdf,.pdf')
})

test('picking a PDF sends its base64 and resets the input', async () => {
  const { input, props } = setup()
  await user.upload(input, pdf())
  await waitFor(() => expect(props.onPdf).toHaveBeenCalledWith(Buffer.from('%PDF-1.4 resume').toString('base64')))
  expect(input.value).toBe('')
  expect(props.onError).not.toHaveBeenCalled()
})

test('base64 without Uint8Array.prototype.toBase64 (as in Node): exact, also across chunk borders', async () => {
  expect('toBase64' in Uint8Array.prototype).toBe(false)
  const { input, props } = setup()
  await user.upload(input, pdf())
  await waitFor(() => expect(props.onPdf).toHaveBeenCalledWith('JVBERi0xLjQgcmVzdW1l'))
  // Longer than one 32 KB chunk, and every byte value, so no chunk border or high byte is mangled.
  const body = new Uint8Array(70_000).map((_, i) => i % 256)
  body.set(new TextEncoder().encode('%PDF-'))
  await user.upload(input, new File([body], 'big.pdf', { type: 'application/pdf' }))
  await waitFor(() => expect(props.onPdf).toHaveBeenLastCalledWith(Buffer.from(body).toString('base64')))
})

test('base64 uses Uint8Array.prototype.toBase64 where the browser has it', async () => {
  Object.defineProperty(Uint8Array.prototype, 'toBase64', { configurable: true, value: () => 'native' })
  onTestFinished(() => {
    Reflect.deleteProperty(Uint8Array.prototype, 'toBase64')
  })
  const { input, props } = setup()
  await user.upload(input, pdf())
  await waitFor(() => expect(props.onPdf).toHaveBeenCalledWith('native'))
})

test('rejects a file that is not really a PDF, whatever its name', async () => {
  const { input, props } = setup()
  await user.upload(input, new File(['hello'], 'fake.pdf', { type: 'application/pdf' }))
  await waitFor(() => expect(props.onError).toHaveBeenCalledWith(uk.pdf.notPdf))
  expect(props.onPdf).not.toHaveBeenCalled()
})

test('rejects files over 10 MB without reading them', async () => {
  const { input, props } = setup()
  const big = pdf()
  Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 })
  const read = vi.spyOn(big, 'arrayBuffer')
  await user.upload(input, big)
  await waitFor(() => expect(props.onError).toHaveBeenCalledWith(uk.pdf.tooBig))
  expect(read).not.toHaveBeenCalled()
})

test('a non-Error failure while reading shows a generic message', async () => {
  const { input, props } = setup()
  const broken = pdf()
  broken.arrayBuffer = () => Promise.reject('disk gone')
  await user.upload(input, broken)
  await waitFor(() => expect(props.onError).toHaveBeenCalledWith(uk.pdf.unreadable))
})

test('drag and drop: highlight while over, read the dropped file', async () => {
  const { zone, props } = setup()
  fireEvent.dragOver(zone)
  expect(zone.dataset.over).toBe('true')
  fireEvent.dragLeave(zone)
  expect(zone.dataset.over).toBe('false')
  fireEvent.dragOver(zone)
  fireEvent.drop(zone, { dataTransfer: { files: [pdf()] } })
  expect(zone.dataset.over).toBe('false')
  await waitFor(() => expect(props.onPdf).toHaveBeenCalledOnce())
})

test("dragging over the zone's own text keeps the highlight; leaving the zone clears it", () => {
  const { zone } = setup()
  fireEvent.dragOver(zone)
  fireEvent(zone, new MouseEvent('dragleave', { bubbles: true, relatedTarget: screen.getByText('Drop resume') }))
  expect(zone.dataset.over).toBe('true')
  fireEvent(zone, new MouseEvent('dragleave', { bubbles: true, relatedTarget: document.body }))
  expect(zone.dataset.over).toBe('false')
})

test('dropping nothing does nothing', async () => {
  const { zone, props } = setup()
  fireEvent.drop(zone, { dataTransfer: { files: [] } })
  await Promise.resolve()
  expect(props.onPdf).not.toHaveBeenCalled()
  expect(props.onError).not.toHaveBeenCalled()
})

test('disabled: drops and picks ignored, no highlight; the input stays focusable unless the key is missing', async () => {
  const { zone, props, rerender } = setup({ disabled: true })
  const input = screen.getByLabelText('Drop resume', { exact: false }) as HTMLInputElement
  expect(input.disabled).toBe(false)
  expect(input.getAttribute('aria-disabled')).toBe('true')
  fireEvent.dragOver(zone)
  expect(zone.dataset.over).toBe('false')
  fireEvent.change(input, { target: { files: [pdf()] } })
  fireEvent.drop(zone, { dataTransfer: { files: [pdf()] } })
  await new Promise(r => setTimeout(r, 10))
  expect(props.onPdf).not.toHaveBeenCalled()
  // Not a silent drop: the user hears why the file was not taken.
  expect(props.onError).toHaveBeenCalledWith(uk.pdf.wait)
  rerender(<PdfDrop {...props} needKey />)
  expect((screen.getByLabelText(uk.pdf.needKey) as HTMLInputElement).disabled).toBe(true)
})

test('busy: announces reading instead of the label', () => {
  const { rerender, props } = setup({ busy: true })
  expect(screen.getByRole('status').textContent).toBe(uk.pdf.reading)
  expect(screen.queryByText('Drop resume')).toBeNull()
  rerender(<PdfDrop {...props} busy={false} />)
  expect(screen.getByRole('status').textContent).toBe('')
})
