import { startPreparedRace } from './raceHelpers'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

const sample = JSON.parse(await readFile(new URL('../../examples/algebra.json', import.meta.url), 'utf8'))
const practice = { ...sample, title: '가상 하 난이도 연습', questions: [sample.questions[0]] }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page, name: '분' | '초') => page.getByRole('textbox', { name, exact: true })

async function addSet(page: Page, input: typeof sample) {
  await button(page, '분석 JSON 등록').tap()
  await page.getByLabel('JSON 붙여넣기').fill(JSON.stringify(input))
  await button(page, '입력 검증').tap()
  await field(page, '분').fill('2')
  await button(page, '문제 세트 저장').tap()
  await expect(page.getByRole('heading', { name: '문제 세트 상세' })).toBeVisible()
}

async function finishPractice(page: Page, seconds: number) {
  await button(page, '경쟁자 시뮬레이션 확인').tap()
  await expect(button(page, '시뮬레이션 생성')).toBeEnabled()
  const choices = page.getByRole('radio')
  const previous = await choices.count() ? await choices.first().getAttribute('aria-label') : null
  await button(page, '시뮬레이션 생성').tap()
  if (previous) await expect(page.getByRole('radio', { name: previous, exact: true })).toHaveCount(0)
  await choices.first().check()
  await button(page, '이 상대와 경쟁 준비').tap()
  await startPreparedRace(page, true)
  await expect(button(page, '내 풀이 완료')).toBeEnabled()
  await page.clock.runFor(seconds * 1000)
  await button(page, '내 풀이 완료').tap()
  await page.getByLabel('오답이 없으며 전부 정답임을 확인합니다').check()
  await button(page, '채점 확정').tap()
  await button(page, '메인 화면으로').tap()
}

test('applies a recommendation offline, keeps a manual override across new records and reload, and protects the selected plan', async ({ page, context }) => {
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'))
  await page.goto('/study-pace/')
  await expect(page.getByText('오프라인 사용 준비됨')).toBeVisible()
  await context.setOffline(true)
  await addSet(page, practice)
  await button(page, '경쟁자 시뮬레이션 확인').tap()
  await expect(page.getByText(/추천에 필요한 기록이 부족해요/)).toBeVisible()
  await expect(field(page, '분')).toHaveValue('2')
  await button(page, '뒤로').tap()
  for (const seconds of [6, 9, 19]) {
    await finishPractice(page, seconds)
    if (seconds !== 19) await button(page, practice.title).tap()
  }

  await addSet(page, sample)
  await button(page, '경쟁자 시뮬레이션 확인').tap()
  await expect(page.getByText(/기록 기반 추천 1분 30초 · 최근 기록 3회 참고/)).toBeVisible()
  await expect(page.getByText(/해당 난이도 기록이 부족해 기본 비율로 추정/)).toBeVisible()
  await expect(field(page, '분')).toHaveValue('1')
  await expect(field(page, '초')).toHaveValue('30')
  await button(page, '시뮬레이션 생성').tap()
  const selection = page.getByRole('radio').first()
  await selection.check()
  await field(page, '초').fill('31')
  await field(page, '초').fill('30')
  await expect(page.getByText('직접 입력', { exact: true })).toBeVisible()
  await expect(page.getByText(/입력 방식이 바뀌면 후보를 다시 생성/)).toBeVisible()
  await expect(button(page, '이 상대와 경쟁 준비')).toBeDisabled()

  await button(page, '뒤로').tap()
  await button(page, '뒤로').tap()
  await button(page, practice.title).tap()
  await finishPractice(page, 60)
  await button(page, sample.title).tap()
  await button(page, '경쟁자 시뮬레이션 확인').tap()
  await expect(page.getByText(/기록 기반 추천 2분 00초 · 최근 기록 4회 참고/)).toBeVisible()
  await expect(field(page, '초')).toHaveValue('30')
  await expect(page.getByText('직접 입력', { exact: true })).toBeVisible()
  await field(page, '초').fill('38')
  await page.reload()
  await expect(field(page, '초')).toHaveValue('38')
  await expect(selection).toBeChecked()

  await button(page, '추천 시간 다시 적용').tap()
  await expect(field(page, '분')).toHaveValue('2')
  await expect(field(page, '초')).toHaveValue('0')
  await expect(selection).toBeChecked()
  await expect(button(page, '이 상대와 경쟁 준비')).toBeDisabled()
  await button(page, '시뮬레이션 생성').tap()
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0)
  await page.getByRole('radio').first().check()
  await button(page, '이 상대와 경쟁 준비').tap()
  await expect(page.getByText('기록 기반 추천 시간', { exact: true })).toBeVisible()
  await expect(page.getByText('예상 시간 02:00 · 총 3문제')).toBeVisible()
  await page.reload()
  await expect(page.getByText('기록 기반 추천 시간', { exact: true })).toBeVisible()
})
