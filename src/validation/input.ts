import { DIFFICULTIES, INPUT_VERSION, type Difficulty } from '../domain/settings'
import { MAX_QUESTIONS, type ProblemInput, type Question } from '../domain/problems'

export { MAX_QUESTIONS } from '../domain/problems'

export const MAX_BYTES = 512 * 1024

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function normalizeInput(raw: unknown) {
  const errors: string[] = []
  const warnings: string[] = []
  const fail = (path: string, reason: string) => errors.push(`${path} · ${reason}`)
  const warnUnknown = (value: Record<string, unknown>, fields: string[], path: string) => {
    for (const key of Object.keys(value)) {
      if (!fields.includes(key)) warnings.push(`${path}[${JSON.stringify(key)}] · 지원하지 않는 필드이며 저장에서 제외됩니다.`)
    }
  }

  let data: ProblemInput | undefined
  if (!isObject(raw)) {
    fail('$', 'JSON 객체를 입력하세요.')
    return { errors, warnings, data }
  }
  warnUnknown(raw, ['schemaVersion', 'title', 'subject', 'questions'], '$')
  if (raw.schemaVersion !== INPUT_VERSION) fail('schemaVersion', '숫자 1을 입력하세요.')
  const title = typeof raw.title === 'string' ? raw.title.trim() : ''
  const subject = typeof raw.subject === 'string' ? raw.subject.trim() : ''
  if (!title) fail('title', '제목을 입력하세요.')
  if (!subject) fail('subject', '과목을 입력하세요.')
  if (!Array.isArray(raw.questions) || raw.questions.length === 0 || raw.questions.length > MAX_QUESTIONS) {
    fail('questions', `문제 1~${MAX_QUESTIONS}개를 배열로 입력하세요.`)
    return { errors, warnings, data }
  }

  const seen = new Set<string>()
  const questions: Question[] = []
  for (const [index, value] of raw.questions.entries()) {
    const path = `questions[${index}]`
    if (!isObject(value)) {
      fail(path, '문제는 객체여야 합니다.')
      continue
    }
    const previousErrors = errors.length
    warnUnknown(value, ['number', 'difficulty', 'concepts', 'estimatedSeconds'], path)
    const numeric = typeof value.number === 'number' && Number.isSafeInteger(value.number) && value.number > 0
    const number = typeof value.number === 'string' ? value.number.trim() : numeric ? String(value.number) : ''
    if (!number) fail(`${path}.number`, '비어 있지 않은 문자열 또는 안전한 양의 정수를 입력하세요.')
    else if (seen.has(number)) fail(`${path}.number`, `정규화한 문항 번호 ${number}가 중복됩니다.`)
    else seen.add(number)

    const difficulty = value.difficulty as Difficulty
    if (!DIFFICULTIES.includes(difficulty)) fail(`${path}.difficulty`, '하, 중, 상 중 하나를 입력하세요.')
    const concepts = value.concepts === undefined ? [] : value.concepts
    if (!Array.isArray(concepts) || Array.from(concepts).some(concept => typeof concept !== 'string')) {
      fail(`${path}.concepts`, '문자열 배열을 입력하세요.')
    }
    const estimatedSeconds = value.estimatedSeconds
    if (estimatedSeconds !== undefined &&
      (typeof estimatedSeconds !== 'number' || !Number.isFinite(estimatedSeconds) || estimatedSeconds <= 0)) {
      fail(`${path}.estimatedSeconds`, '유한한 양수를 입력하세요.')
    }
    if (previousErrors === errors.length) {
      const question: Question = { number, difficulty, concepts: concepts as string[] }
      if (typeof estimatedSeconds === 'number') question.estimatedSeconds = estimatedSeconds
      questions.push(question)
    }
  }
  if (errors.length === 0) data = { title, subject, questions }
  return { errors, warnings, data }
}

export function parseInput(source: string): ReturnType<typeof normalizeInput> {
  if (source.length > MAX_BYTES || new TextEncoder().encode(source).length > MAX_BYTES) {
    return { errors: ['입력 크기가 512 KiB를 초과합니다. 파일이나 텍스트를 나누세요.'], warnings: [], data: undefined }
  }
  const trimmed = source.trim()
  const fenced = /^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/.exec(trimmed)
  const json = fenced?.[1] ?? trimmed
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    const position = /position (\d+)/.exec(message)
    const lineColumn = /line (\d+) column (\d+)/.exec(message)
    const before = position ? json.slice(0, Number(position[1])).split(/\r\n|\r|\n/) : undefined
    const location = before ? `${before.length}행 ${before.at(-1)!.length + 1}열` :
      lineColumn ? `${lineColumn[1]}행 ${lineColumn[2]}열` :
      /end of/i.test(message) ? '입력 끝' : '루트($)'
    return { errors: [`${location} · JSON 문법을 확인하세요. 따옴표, 쉼표, 닫는 괄호를 점검하세요.`], warnings: [], data: undefined }
  }
  return normalizeInput(value)
}
