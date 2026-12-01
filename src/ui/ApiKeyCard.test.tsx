import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, test, vi } from 'vitest'
import { uk } from '../locales/uk.ts'
import type { ModelId } from '../settings.ts'
import { ApiKeyCard, type KeyStatus } from './ApiKeyCard.tsx'

type Overrides = Partial<Parameters<typeof ApiKeyCard>[0]>

function setup(over: Overrides = {}) {
  const props = {
    apiKey: '',
    remember: false,
    model: 'claude-sonnet-5-5' as ModelId,
    status: { kind: 'empty' } as KeyStatus,
    onKey: vi.fn(),
    onRemember: vi.fn(),
    onModel: vi.fn(),
    onCheck: vi.fn(),
    onForget: vi.fn(),
    ...over,
  }
  render(<ApiKeyCard {...props} />)
  return props
}

const keyInput = () => screen.getByLabelText('API key') as HTMLInputElement

describe('ApiKeyCard', () => {
  test('empty: title, masked input, actions disabled, no forget link, session note', () => {
    setup()
    expect(screen.getByRole('heading', { name: uk.key.title })).toBeTruthy()
    expect(keyInput().type).toBe('password')
    expect((screen.getByRole('button', { name: uk.key.show }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: uk.key.check }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: uk.key.forget })).toBeNull()
    expect(screen.getByText(uk.key.privacy, { exact: false })).toBeTruthy()
    expect((screen.getByRole('link', { name: uk.key.createKey }) as HTMLAnchorElement).href).toContain('platform.claude.com')
    const console = screen.getByRole('link', { name: uk.key.createKey })
    expect(console.getAttribute('rel')).toBe('noopener noreferrer')
    expect(console.getAttribute('target')).toBe('_blank')
  })

  test('typing reports a trimmed key', async () => {
    // Controlled wrapper so the input really changes while typing.
    const onKey = vi.fn()
    function Wrapper() {
      const [key, setKey] = useState('')
      return (
        <ApiKeyCard
          apiKey={key}
          remember={false}
          model="claude-sonnet-5-5"
          status={{ kind: key ? 'unchecked' : 'empty' }}
          onKey={k => {
            onKey(k)
            setKey(k)
          }}
          onRemember={vi.fn()}
          onModel={vi.fn()}
          onCheck={vi.fn()}
          onForget={vi.fn()}
        />
      )
    }
    render(<Wrapper />)
    await userEvent.type(keyInput(), ' sk-ant-x ')
    expect(onKey).toHaveBeenLastCalledWith('sk-ant-x')
    expect(keyInput().value).toBe('sk-ant-x')
  })

  test('a cleared key masks the field again', async () => {
    function Wrapper() {
      const [key, setKey] = useState('sk-ant-x')
      return (
        <ApiKeyCard
          apiKey={key}
          remember={false}
          model="claude-sonnet-5-5"
          status={{ kind: key ? 'unchecked' : 'empty' }}
          onKey={setKey}
          onRemember={vi.fn()}
          onModel={vi.fn()}
          onCheck={vi.fn()}
          onForget={() => setKey('')}
        />
      )
    }
    render(<Wrapper />)
    await userEvent.click(screen.getByRole('button', { name: uk.key.show }))
    expect(keyInput().type).toBe('text')
    await userEvent.click(screen.getByRole('button', { name: uk.key.forget }))
    expect(keyInput().type).toBe('password')
    await userEvent.type(keyInput(), 'sk-ant-y')
    expect(keyInput().type).toBe('password')
  })

  test('show / hide toggles masking', async () => {
    setup({ apiKey: 'sk-ant-x', status: { kind: 'unchecked' } })
    await userEvent.click(screen.getByRole('button', { name: uk.key.show }))
    expect(keyInput().type).toBe('text')
    await userEvent.click(screen.getByRole('button', { name: uk.key.hide }))
    expect(keyInput().type).toBe('password')
  })

  test('check by button and by Enter', async () => {
    const p = setup({ apiKey: 'sk-ant-x', status: { kind: 'unchecked' } })
    await userEvent.click(screen.getByRole('button', { name: uk.key.check }))
    await userEvent.type(keyInput(), '{Enter}')
    expect(p.onCheck).toHaveBeenCalledTimes(2)
  })

  test('checking state marks the button unavailable but keeps it focusable', async () => {
    const p = setup({ apiKey: 'sk-ant-x', status: { kind: 'checking' } })
    const button = screen.getByRole('button', { name: uk.key.checking }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    await userEvent.click(button)
    expect(p.onCheck).not.toHaveBeenCalled()
  })

  test('status messages', () => {
    const { rerender } = render(<div />)
    const card = (status: KeyStatus, apiKey = 'sk-ant-x') => (
      <ApiKeyCard
        apiKey={apiKey}
        remember={false}
        model="claude-sonnet-5-5"
        status={status}
        onKey={vi.fn()}
        onRemember={vi.fn()}
        onModel={vi.fn()}
        onCheck={vi.fn()}
        onForget={vi.fn()}
      />
    )
    rerender(card({ kind: 'ok' }))
    expect(screen.getByRole('status').textContent).toBe(uk.key.works)
    expect(keyInput().getAttribute('aria-invalid')).toBe('false')

    rerender(card({ kind: 'error', message: uk.errors.auth }))
    expect(screen.getByRole('status').textContent).toBe(uk.errors.auth)
    expect(keyInput().getAttribute('aria-invalid')).toBe('true')

    rerender(card({ kind: 'unchecked' }, 'not-a-claude-key'))
    expect(screen.getByRole('status').textContent).toBe(uk.key.looksWrong)

    rerender(card({ kind: 'unchecked' }))
    expect(screen.getByRole('status').textContent).toBe('')
  })

  test('remember, forget and model', async () => {
    const p = setup({ apiKey: 'sk-ant-x', remember: true, status: { kind: 'ok' } })
    await userEvent.click(screen.getByRole('checkbox', { name: uk.key.remember }))
    expect(p.onRemember).toHaveBeenCalledWith(false)
    await userEvent.click(screen.getByRole('button', { name: uk.key.forget }))
    expect(p.onForget).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(keyInput())
    await userEvent.selectOptions(screen.getByRole('combobox'), 'claude-haiku-5-5')
    expect(p.onModel).toHaveBeenCalledWith('claude-haiku-5-5')
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual([
      `Claude Sonnet 5.5 — ${uk.models.recommended}`,
      `Claude Opus 5.5 — ${uk.models.precise}`,
      `Claude Haiku 5.5 — ${uk.models.cheapest}`,
    ])
  })
})
