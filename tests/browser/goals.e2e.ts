import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import type { BackupEnvelope } from '../../src/domain/backup'

test.use({ timezoneId: 'America/Los_Angeles' })

const appPath = '/study-pace/'
const title = '기출 한 세트씩 풀기'
const firstDay = new Date('2030-01-01T14:59:55Z')
const afterTwoDays = new Date('2030-01-02T15:00:01Z')
const legacyBackup = new URL('../fixtures/stage1-algebra-backup.json', import.meta.url)

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const metric = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('..')
const day = (page: Page, date: string, state: string) => page.getByRole('cell', { name: `${date} ${state}`, exact: true })

async function setClock(page: Page, date = firstDay) {
  await page.clock.install({ time: new Date(date.getTime() - 30_000) })
  await page.clock.pauseAt(date)
}

async function createGoal(page: Page) {
  await button(page, '장기 목표 경쟁').tap()
  await heading(page, '장기 목표 경쟁').waitFor()
  await button(page, '새 목표').tap()
  await page.getByLabel('목표명', { exact: true }).fill(title)
  await page.getByLabel('시작일', { exact: true }).fill('2030-01-01')
  await page.getByLabel('종료일', { exact: true }).fill('2030-01-10')
  await button(page, '예정일 미리보기').tap()
  await expect(page.getByRole('alert')).toContainText('한 날짜 이상')
  await expect(button(page, '목표 저장')).toHaveCount(0)
  await page.getByRole('checkbox', { name: '화요일', exact: true }).check()
  await page.getByRole('checkbox', { name: '목요일', exact: true }).check()
  await page.getByLabel('추가 날짜', { exact: true }).fill('2030-01-02')
  await button(page, '날짜 추가').tap()
  await page.getByLabel('제외 날짜', { exact: true }).fill('2030-01-03')
  await button(page, '날짜 제외').tap()
  await button(page, '예정일 미리보기').tap()
  const summary = heading(page, '실천 예정일').locator('..')
  await expect(summary).toContainText('총 4일')
  for (const date of ['01', '02', '08', '10']) await expect(summary).toContainText(`2030-01-${date}`)
  await expect(summary).not.toContainText('2030-01-03')
  await button(page, '목표 저장').tap()
  await heading(page, title).waitFor()
}

async function exportBackup(page: Page) {
  await button(page, '백업·복원').tap()
  const downloaded = page.waitForEvent('download')
  await button(page, '백업 내보내기').tap()
  const raw = await readFile(await (await downloaded).path())
  return { raw, backup: JSON.parse(raw.toString()) as BackupEnvelope }
}

async function restoreBackup(page: Page, raw: Uint8Array) {
  await page.getByLabel('백업 JSON 파일 선택').setInputFiles({
    name: 'synthetic-goals-backup.json', mimeType: 'application/json', buffer: Buffer.from(raw),
  })
  await expect(page.getByText('복원 준비됨', { exact: true })).toBeVisible()
  await button(page, '복원 확인').tap()
  await button(page, '복원 실행').tap()
  await heading(page, '복원 완료').waitFor()
}

test('previews recurrence and exceptions, checks and cancels today, and advances on Seoul midnight offline', async ({ page, context }) => {
  await setClock(page)
  await page.goto(appPath)
  await expect(page.getByText('오프라인 사용 준비됨', { exact: true })).toBeVisible()
  await createGoal(page)
  await expect(metric(page, '경쟁자 진행률')).toContainText('0%')
  await expect(metric(page, '꾸준함 점수')).toContainText('평가 전')
  await expect(day(page, '2030-01-01', '오늘 예정')).toBeVisible()
  await expect(day(page, '2030-01-02', '미래 예정')).toBeVisible()
  await expect(day(page, '2030-01-03', '쉬는 날')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(820)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const detailURL = page.url()
  await button(page, '홈으로').tap()
  await expect(heading(page, '오늘 할 목표')).toBeVisible()
  await expect(button(page, title)).toBeVisible()
  await context.setOffline(true)
  await button(page, '완료 체크').tap()
  await expect(button(page, '완료 취소')).toBeVisible()
  await button(page, '완료 취소').tap()
  await expect(button(page, '완료 체크')).toBeVisible()
  await button(page, '완료 체크').tap()
  await expect(button(page, '완료 취소')).toBeVisible()
  await button(page, title).tap()
  await expect(metric(page, '꾸준함 점수')).toContainText('100')
  await expect(metric(page, '연속 실천일')).toContainText('1')
  await expect(metric(page, '이번 주 완료 횟수')).toContainText('1')

  await page.clock.runFor(6_000)
  await page.goto(detailURL)
  await page.reload()
  await expect(day(page, '2030-01-01', '완료')).toBeVisible()
  await expect(day(page, '2030-01-02', '오늘 예정')).toBeVisible()
  await expect(metric(page, '경쟁자 진행률')).toContainText('25%')
  await expect(metric(page, '꾸준함 점수')).toContainText('100')
  await page.clock.fastForward('24:00:00')
  await expect(metric(page, '경쟁자 진행률')).toContainText('50%')
  await expect(metric(page, '꾸준함 점수')).toContainText('50')
  await expect(metric(page, '연속 실천일')).toContainText('0')
  await expect(day(page, '2030-01-02', '미실천')).toBeVisible()
  await expect(button(page, '완료 체크')).toHaveCount(0)
  await expect(button(page, '완료 취소')).toHaveCount(0)
})

test('two tabs persist one check, preview and log future changes, and preserve archived goals across backups', async ({ page, context, browser }) => {
  await setClock(page)
  await page.goto(appPath)
  await createGoal(page)
  const detailURL = page.url()
  const other = await context.newPage()
  await setClock(other)
  await other.goto(detailURL)
  await expect(button(other, '완료 체크')).toBeEnabled()
  // Dispatch each tab's action from its rendered pre-check snapshot.
  await Promise.all([page, other].map(tab => button(tab, '완료 체크').evaluate((element: HTMLButtonElement) => {
    element.click()
    element.click()
  })))
  await page.reload()
  await expect(day(page, '2030-01-01', '완료')).toBeVisible()
  await other.close()

  await page.clock.setSystemTime(afterTwoDays)
  await page.reload()
  await expect(metric(page, '경쟁자 진행률')).toContainText('50%')
  await button(page, '미래 일정 수정').tap()
  await page.getByLabel('제외 날짜', { exact: true }).fill('2030-01-10')
  await button(page, '날짜 제외').tap()
  await button(page, '변경 미리보기').tap()
  await expect(metric(page, '변경 전 예정일')).toContainText('4')
  await expect(metric(page, '변경 후 예정일')).toContainText('3')
  await expect(metric(page, '변경 전 진행률')).toContainText('50%')
  await expect(metric(page, '변경 후 진행률')).toContainText('67%')
  await button(page, '변경 적용').tap()
  await expect(day(page, '2030-01-10', '쉬는 날')).toBeVisible()
  await expect(day(page, '2030-01-01', '완료')).toBeVisible()
  await expect(day(page, '2030-01-02', '미실천')).toBeVisible()

  await button(page, '목표 보관').tap()
  await button(page, '보관 확인').tap()
  await expect(page.getByText('보관됨', { exact: true })).toBeVisible()
  await button(page, '홈으로').tap()
  const { raw, backup } = await exportBackup(page)
  const { goals, goalChecks, goalScheduleChanges } = backup.data
  expect(backup.backupFormatVersion).toBe(5)
  expect(goals).toHaveLength(1)
  expect(goals![0]).toMatchObject({
    title, status: 'archived', archivedOn: '2030-01-03', scheduledDates: ['2030-01-01', '2030-01-02', '2030-01-08'],
  })
  expect(goalChecks).toHaveLength(1)
  expect(goalChecks![0]).toMatchObject({ goalId: goals![0].id, date: '2030-01-01', completed: true })
  expect(goalScheduleChanges).toHaveLength(1)
  expect(goalScheduleChanges![0]).toMatchObject({ goalId: goals![0].id, effectiveDate: '2030-01-03' })

  await restoreBackup(page, await readFile(legacyBackup))
  await page.goto(detailURL)
  await expect(page.getByText('보관됨', { exact: true })).toBeVisible()
  await expect(page.getByText(goals![0].opponentName, { exact: false }).first()).toBeVisible()

  const fresh = await browser.newContext({ hasTouch: true, timezoneId: 'America/Los_Angeles' })
  try {
    const restored = await fresh.newPage()
    await setClock(restored, afterTwoDays)
    await restored.goto(page.url().split('#')[0])
    await button(restored, '백업·복원').tap()
    await restoreBackup(restored, raw)
    await restored.goto(detailURL)
    await heading(restored, title).waitFor()
    await expect(day(restored, '2030-01-01', '완료')).toBeVisible()
    await expect(restored.getByText(goals![0].opponentName, { exact: false }).first()).toBeVisible()
  } finally {
    await fresh.close()
  }
})
