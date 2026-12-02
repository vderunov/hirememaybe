import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { uk } from '../locales/uk.ts'
import { ChipInput } from './ChipInput.tsx'

type Extra = Partial<Parameters<typeof ChipInput>[0]>

// Controlled wrapper that also reports every change.
function setup(initial: string[] = [], extra: Extra = {}) {
  const onChange = vi.fn()
  function Wrapper() {
    const [values, setValues] = useState(initial)
    return (
      <>
        <label htmlFor="chips">Chips</label>
        <ChipInput
          id="chips"
          values={values}
          onChange={v => {
            onChange(v)
            setValues(v)
          }}
          max={3}
          maxLength={10}
          placeholder="Add…"
          {...extra}
        />
      </>
    )
  }
  render(<Wrapper />)
  return { onChange, input: () => screen.queryByLabelText('Chips') as HTMLInputElement | null }
}

// jsdom has no elementFromPoint; give it one for the drag tests to spy on.
beforeEach(() => {
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null })
})
afterEach(() => {
  Reflect.deleteProperty(document, 'elementFromPoint')
})

const chips = () => screen.queryAllByRole('button').map(b => b.getAttribute('aria-label'))
const announced = () => screen.getByRole('status').textContent

test('Enter adds a trimmed chip and clears the draft; placeholder only when empty', async () => {
  const { input, onChange } = setup()
  expect(input()!.placeholder).toBe('Add…')
  await userEvent.type(input()!, '  React  {Enter}')
  expect(onChange).toHaveBeenLastCalledWith(['React'])
  expect(input()!.value).toBe('')
  expect(input()!.placeholder).toBe('')
})

test('Enter on a blank draft does nothing', async () => {
  const { input, onChange } = setup()
  await userEvent.type(input()!, '   {Enter}')
  expect(onChange).not.toHaveBeenCalled()
})

test('duplicates (case-insensitive) and over-long values are skipped', async () => {
  const { input, onChange } = setup(['React'])
  await userEvent.type(input()!, 'react{Enter}')
  // Nothing was added, so nothing changed.
  expect(onChange).not.toHaveBeenCalled()
  expect(announced()).toBe(uk.chip.duplicate('react'))
  fireEvent.paste(input()!, { clipboardData: { getData: () => 'way-too-long-value,Vue' } })
  expect(onChange).toHaveBeenLastCalledWith(['React', 'Vue'])
  expect(announced()).toBe(uk.chip.tooLong(10))
  // The over-long value stays in the field to be shortened.
  expect(input()!.value).toBe('way-too-long-value')
  // A skipped value is explained on screen, not only to screen readers.
  expect(screen.getByRole('status').className).not.toBe('sr-only')
  await userEvent.click(screen.getByRole('button', { name: uk.chip.remove('Vue') }))
  expect(screen.getByRole('status').className).toBe('sr-only')
})

test('pasting a list splits it on newlines, commas and semicolons, up to max; a full input turns read-only', () => {
  const { input, onChange } = setup()
  fireEvent.paste(input()!, { clipboardData: { getData: () => 'React\nVue, ,Svelte;Angular' } })
  expect(onChange).toHaveBeenLastCalledWith(['React', 'Vue', 'Svelte'])
  expect(announced()).toBe(uk.chip.full(3))
  expect(input()!.readOnly).toBe(true)
  expect(input()!.placeholder).toBe(uk.chip.full(3))
})

test('a pasted list joins the typed text at the caret before it is split', async () => {
  const { input, onChange } = setup()
  await userEvent.type(input()!, 'Re')
  await userEvent.paste('act,Vue')
  expect(onChange).toHaveBeenCalledOnce()
  expect(onChange).toHaveBeenLastCalledWith(['React', 'Vue'])
  expect(input()!.value).toBe('')

  await userEvent.type(input()!, 'Svelte')
  input()!.setSelectionRange(0, 0)
  await userEvent.paste('Go;')
  expect(onChange).toHaveBeenLastCalledWith(['React', 'Vue', 'Go'])
  expect(onChange).toHaveBeenCalledTimes(2)
})

test('Enter that confirms an IME composition adds no chip', () => {
  const { input, onChange } = setup()
  fireEvent.change(input()!, { target: { value: 'にほん' } })
  fireEvent.keyDown(input()!, { key: 'Enter', isComposing: true })
  expect(onChange).not.toHaveBeenCalled()
  expect(input()!.value).toBe('にほん')
})

test('Enter never submits the surrounding form, even on a blank draft', async () => {
  const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
  render(
    <form onSubmit={onSubmit}>
      <label htmlFor="chips">Chips</label>
      <ChipInput id="chips" values={[]} onChange={vi.fn()} max={3} maxLength={10} />
    </form>,
  )
  await userEvent.type(screen.getByLabelText('Chips'), '{Enter}')
  await userEvent.type(screen.getByLabelText('Chips'), 'React{Enter}')
  expect(onSubmit).not.toHaveBeenCalled()
})

test('pasting a single value is left to the browser', () => {
  const { input, onChange } = setup()
  fireEvent.paste(input()!, { clipboardData: { getData: () => 'React' } })
  expect(onChange).not.toHaveBeenCalled()
})

test('blur commits the draft; blank blur does nothing', async () => {
  const { input, onChange } = setup()
  await userEvent.type(input()!, 'Node')
  fireEvent.blur(input()!)
  expect(onChange).toHaveBeenLastCalledWith(['Node'])
  fireEvent.blur(input()!)
  expect(onChange).toHaveBeenCalledTimes(1)
})

test('Backspace on an empty draft removes the last chip; with text it edits the text', async () => {
  const { input, onChange } = setup(['React', 'Vue'])
  await userEvent.type(input()!, 'x{Backspace}')
  expect(onChange).not.toHaveBeenCalled()
  await userEvent.type(input()!, '{Backspace}')
  expect(onChange).toHaveBeenLastCalledWith(['React'])
  expect(announced()).toBe(uk.chip.removed('Vue'))
})

test('Backspace with no chips does nothing', async () => {
  const { input, onChange } = setup()
  await userEvent.type(input()!, '{Backspace}')
  expect(onChange).not.toHaveBeenCalled()
})

test('× removes that chip, says so and keeps focus in the field', async () => {
  const { input, onChange } = setup(['React', 'Vue'])
  expect(chips()).toEqual([uk.chip.remove('React'), uk.chip.remove('Vue')])
  await userEvent.click(screen.getByRole('button', { name: uk.chip.remove('React') }))
  expect(onChange).toHaveBeenLastCalledWith(['Vue'])
  expect(announced()).toBe(uk.chip.removed('React'))
  expect(document.activeElement).toBe(input())
})

test('clicking the empty area focuses the input, clicking a chip does not', async () => {
  const { input } = setup(['React'])
  const box = input()!.parentElement!
  await userEvent.click(screen.getByText('React'))
  expect(document.activeElement).not.toBe(input())
  await userEvent.click(box)
  expect(document.activeElement).toBe(input())
})

test('describe decorates chips with tag, tone, tooltip and label', () => {
  setup(['http://x'], {
    describe: v => ({ label: `label:${v}`, tag: 'url', tone: 'bad', title: 'why' }),
  })
  const chip = screen.getByText('label:http://x')
  expect(chip.getAttribute('data-tone')).toBe('bad')
  expect(chip.getAttribute('title')).toBe('why')
  expect(chip.querySelector('i')!.textContent).toBe('url')
})

test('an over-long value typed and confirmed stays in the field; a later valid one clears it', async () => {
  const { input, onChange } = setup()
  await userEvent.type(input()!, 'abcdefghijklmnop{Enter}')
  expect(onChange).not.toHaveBeenCalled()
  expect(input()!.value).toBe('abcdefghijklmnop')
  await userEvent.clear(input()!)
  await userEvent.type(input()!, 'Vue{Enter}')
  expect(input()!.value).toBe('')
})

test('reorder: Alt+Arrow on a remove button moves the chip and announces its place', async () => {
  const { onChange } = setup(['a', 'b', 'c'], { reorder: true })
  screen.getByRole('button', { name: uk.chip.remove('c') }).focus()
  await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}')
  expect(onChange).toHaveBeenLastCalledWith(['a', 'c', 'b'])
  expect(announced()).toBe(uk.chip.moved('c', 2, 3))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: uk.chip.remove('c') }))

  onChange.mockClear()
  await userEvent.keyboard('{Alt>}{ArrowLeft}{ArrowLeft}{/Alt}')
  expect(onChange).toHaveBeenCalledTimes(1)
  expect(chips()).toEqual([uk.chip.remove('c'), uk.chip.remove('a'), uk.chip.remove('b')])
})

test('reorder: the moved chip keeps focus, also when it moves right', async () => {
  setup(['a', 'b', 'c'], { reorder: true })
  const a = screen.getByRole('button', { name: uk.chip.remove('a') })
  a.focus()
  // Browsers drop focus from a node moved in the DOM (jsdom keeps it, so do what browsers do here);
  // React's commit puts it back on the element that had it.
  const { insertBefore, appendChild } = Node.prototype
  const blurMoved = (node: Node) => node.contains(document.activeElement) && (document.activeElement as HTMLElement).blur()
  vi.spyOn(Node.prototype, 'insertBefore').mockImplementation(function (this: Node, node, child) {
    blurMoved(node)
    return insertBefore.call(this, node, child)
  } as typeof insertBefore)
  vi.spyOn(Node.prototype, 'appendChild').mockImplementation(function (this: Node, node) {
    blurMoved(node)
    return appendChild.call(this, node)
  } as typeof appendChild)
  await userEvent.keyboard('{Alt>}{ArrowRight}{ArrowRight}{/Alt}')
  expect(chips()).toEqual([uk.chip.remove('b'), uk.chip.remove('c'), uk.chip.remove('a')])
  expect(document.activeElement).toBe(a)
})

test('reorder: dragging a chip over another moves it there', () => {
  const { onChange } = setup(['a', 'b', 'c'], { reorder: true })
  const chip = (v: string) => screen.getByRole('button', { name: uk.chip.remove(v) }).parentElement as HTMLElement
  const a = chip('a')
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(chip('c'))

  // A plain press and release is not a move.
  fireEvent.pointerDown(a, { button: 0, pointerId: 1 })
  fireEvent.pointerUp(a, { pointerId: 1 })
  expect(onChange).not.toHaveBeenCalled()
  expect(announced()).toBe('')

  fireEvent.pointerDown(a, { button: 0, pointerId: 1 })
  fireEvent.pointerMove(a, { pointerId: 1 })
  expect(onChange).toHaveBeenLastCalledWith(['b', 'c', 'a'])
  // Moving chips in the DOM drops pointer capture, so the release can land anywhere on the page.
  fireEvent.pointerUp(document.body, { pointerId: 1 })
  expect(announced()).toBe(uk.chip.moved('a', 3, 3))
  expect(document.querySelector('[data-dragged]')).toBeNull()
})

test('without reorder chips do not move', async () => {
  const { onChange } = setup(['a', 'b'])
  screen.getByRole('button', { name: uk.chip.remove('b') }).focus()
  await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}')
  expect(onChange).not.toHaveBeenCalled()
})

test('reorder: a drag over the same chip or outside the list moves nothing; a cancelled drag ends quietly', () => {
  const { onChange } = setup(['a', 'b', 'c'], { reorder: true })
  const chip = (v: string) => screen.getByRole('button', { name: uk.chip.remove(v) }).parentElement as HTMLElement
  const a = chip('a')
  let target: Element | null = a
  vi.spyOn(document, 'elementFromPoint').mockImplementation(() => target)

  fireEvent.pointerDown(a, { button: 0, pointerId: 1 })
  fireEvent.pointerMove(a, { pointerId: 1 })
  target = document.body
  fireEvent.pointerMove(a, { pointerId: 1 })
  target = null
  fireEvent.pointerMove(a, { pointerId: 1 })
  expect(onChange).not.toHaveBeenCalled()
  expect(document.querySelector('[data-dragged]')).not.toBeNull()
  fireEvent.pointerCancel(window, { pointerId: 1 })
  expect(document.querySelector('[data-dragged]')).toBeNull()
  expect(announced()).toBe('')
})

test('reorder: Alt+Right on the last chip stays put', async () => {
  const { onChange } = setup(['a', 'b'], { reorder: true })
  screen.getByRole('button', { name: uk.chip.remove('b') }).focus()
  await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}')
  expect(onChange).not.toHaveBeenCalled()
})
