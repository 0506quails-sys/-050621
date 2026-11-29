// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { Register } from '../src/features/Register'
import { sample, sampleJson } from '../src/features/sample'
import type { Repository } from '../src/storage/repository'

afterEach(cleanup)

function start(source: string, add: Repository['add']) {
  render(<Register repository={{ add, list: vi.fn(), backup: vi.fn() }} onSaved={vi.fn()} onBack={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('JSON 붙여넣기'), { target: { value: source } })
  fireEvent.click(screen.getByRole('button', { name: '입력 검증' }))
}

test('shows HTML-looking text literally and does not derive the user time', () => {
  const title = '<img src=x onerror="alert(1)">'
  start(JSON.stringify({ ...sample, title }), vi.fn())
  expect(screen.getByText(title).querySelector('img')).toBeNull()
  expect((screen.getByLabelText('분') as HTMLInputElement).value).toBe('')
  expect(screen.getByText('60초')).toBeDefined()
})

test('invalid JSON cannot be saved', () => {
  const add = vi.fn()
  start('{"broken": }', add)
  fireEvent.click(screen.getByRole('button', { name: '문제 세트 저장' }))
  expect(add).not.toHaveBeenCalled()
})

test('repeated submit is locked and a quota failure preserves draft and time', async () => {
  let reject!: (reason: Error) => void
  const add = vi.fn<Repository['add']>(() => new Promise((_, fail) => { reject = fail }))
  start(sampleJson, add)
  const minutes = screen.getByLabelText('분') as HTMLInputElement
  const seconds = screen.getByLabelText('초') as HTMLInputElement
  fireEvent.change(minutes, { target: { value: '8' } })
  fireEvent.change(seconds, { target: { value: '12' } })
  const form = minutes.closest('form')!
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect(add).toHaveBeenCalledTimes(1)
  expect(add.mock.calls[0][1]).toBe(492)
  reject(new DOMException('', 'QuotaExceededError'))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('공간이 부족'))
  expect((screen.getByLabelText('JSON 붙여넣기') as HTMLTextAreaElement).value).toBe(sampleJson)
  expect(minutes.value).toBe('8')
  expect(seconds.value).toBe('12')
})
