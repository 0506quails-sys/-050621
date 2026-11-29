import { expect, test } from 'vitest'
import { allocateTime, countDifficulties, expectedSeconds } from '../src/domain/problems'
import { sample, sampleJson } from '../src/features/sample'
import { MAX_BYTES, MAX_QUESTIONS, parseInput } from '../src/validation/input'

test('normalizes numbers, preserves order and reports ignored fields', () => {
  const result = parseInput(JSON.stringify({ ...sample, total: 9, title: ' 제목 ',
    questions: [{ number: 1, difficulty: '하', note: true }, { number: ' 01 ', difficulty: '중' }, sample.questions[2]] }))
  expect(result.errors).toEqual([])
  expect(result.warnings).toHaveLength(2)
  expect(result.data).toEqual({ title: '제목', subject: '수학',
    questions: [{ number: '1', difficulty: '하', concepts: [] },
      { number: '01', difficulty: '중', concepts: [] }, sample.questions[2]] })
})

test.each(['json', ''])('accepts a single whole code block (%s)', tag => {
  expect(parseInput(['```' + tag, sampleJson, '```'].join('\n')).data).toBeDefined()
})

test.each([
  [{ schemaVersion: 2 }, 'schemaVersion'],
  [{ schemaVersion: undefined }, 'schemaVersion'],
  [{ title: undefined }, 'title'],
  [{ subject: '  ' }, 'subject'],
  [{ questions: [] }, 'questions'],
  [{ questions: Array(MAX_QUESTIONS + 1).fill(sample.questions[0]) }, 'questions'],
  [{ questions: [{ number: 1, difficulty: '하' }, { number: ' 1 ', difficulty: '중' }] }, 'questions[1].number'],
  [{ questions: [{ number: -1, difficulty: '상' }] }, 'questions[0].number'],
  [{ questions: [{ ...sample.questions[0], difficulty: '어려움' }] }, 'questions[0].difficulty'],
  [{ questions: [{ ...sample.questions[0], difficulty: undefined }] }, 'questions[0].difficulty'],
  [{ questions: [{ ...sample.questions[0], estimatedSeconds: -1 }] }, 'questions[0].estimatedSeconds'],
  [{ questions: [{ ...sample.questions[0], concepts: [1] }] }, 'questions[0].concepts'],
])('rejects invalid fields %j', (patch, path) => {
  const result = parseInput(JSON.stringify({ ...sample, ...patch }))
  expect(result.errors.join()).toContain(path)
  expect(result.data).toBeUndefined()
})

test('rejects syntax errors, surrounding prose, multiple fences and oversized UTF-8 text', () => {
  expect(parseInput('{"x": }').errors[0]).toContain('JSON 문법')
  expect(parseInput('분석 결과\n' + sampleJson).data).toBeUndefined()
  const fenced = ['```json', sampleJson, '```'].join('\n')
  expect(parseInput(fenced + '\n' + fenced).data).toBeUndefined()
  expect(parseInput('한'.repeat(Math.floor(MAX_BYTES / 3) + 1)).errors[0]).toContain('512 KiB')
})

test('counts difficulties and allocates time in a 1:2:4 ratio', () => {
  expect(countDifficulties(parseInput(sampleJson).data!.questions)).toEqual({ 하: 1, 중: 1, 상: 1 })
  const allocation = allocateTime({ 하: 2, 중: 1, 상: 1 }, 480)
  expect(allocation).toEqual({ baseSeconds: 60, 하: 60, 중: 120, 상: 240 })
  expect(2 * allocation.하 + allocation.중 + allocation.상).toBeCloseTo(480)
  expect(allocateTime({ 하: 0, 중: 0, 상: 3 }, 17).상 * 3).toBeCloseTo(17)
  expect(() => allocateTime({ 하: 0, 중: 0, 상: 0 }, 17)).toThrow()
  expect(() => allocateTime({ 하: 1, 중: 0, 상: 0 }, Infinity)).toThrow()
})

test('converts a positive minute-second entry without consulting GPT estimates', () => {
  expect(expectedSeconds('8', '12')).toBe(492)
  for (const [minutes, seconds] of [['0', '0'], ['-1', '1'], ['1', '60'], ['1', '1.5'], ['1', ''], ['Infinity', '1']]) {
    expect(() => expectedSeconds(minutes, seconds)).toThrow()
  }
})
