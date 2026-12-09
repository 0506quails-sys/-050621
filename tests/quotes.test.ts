import { expect, test } from 'vitest'
import { goalDate } from '../src/domain/goals'
import { DAILY_QUOTES, selectDailyQuote } from '../src/domain/quotes'

test('all daily quotes have distinct IDs and Korean bodies with author, original, and source', () => {
  expect(DAILY_QUOTES.length).toBeGreaterThanOrEqual(60)
  expect(new Set(DAILY_QUOTES.map(quote => quote.id)).size).toBe(DAILY_QUOTES.length)
  expect(new Set(DAILY_QUOTES.map(quote => quote.text.normalize('NFKC').replace(/[\p{P}\s]/gu, ''))).size)
    .toBe(DAILY_QUOTES.length)
  for (const quote of DAILY_QUOTES) {
    expect(quote.id).toMatch(/^[a-z]+(?:-[a-z]+)*$/)
    expect(quote.text).toMatch(/[가-힣]/)
    expect(quote.author).toMatch(/[가-힣]/)
    expect(quote.original.trim()).not.toBe('')
    expect(new URL(quote.sourceUrl).protocol).toBe('https:')
    expect(quote.source.split(' · ').every(part => part.trim())).toBe(true)
    expect(quote.source).toContain(' · ')
    expect(['direct', 'paraphrase']).toContain(quote.translation)
  }
})

test('the schedule cycles in fixed order using the date in Seoul instead of UTC', () => {
  const before = Date.parse('2026-12-08T14:59:59.999Z')
  const after = before + 1
  expect(goalDate(before)).toBe('2026-12-08')
  expect(goalDate(after)).toBe('2026-12-09')
  const index = DAILY_QUOTES.indexOf(selectDailyQuote(goalDate(before)))
  expect(selectDailyQuote(goalDate(after))).toBe(DAILY_QUOTES[(index + 1) % DAILY_QUOTES.length])
  expect(selectDailyQuote('2026-01-01')).toBe(DAILY_QUOTES[0])
  expect(selectDailyQuote('2025-12-31')).toBe(DAILY_QUOTES.at(-1))
  const oneCycleLater = new Date(Date.UTC(2026, 0, 1 + DAILY_QUOTES.length)).toISOString().slice(0, 10)
  expect(selectDailyQuote(oneCycleLater)).toBe(DAILY_QUOTES[0])
})
