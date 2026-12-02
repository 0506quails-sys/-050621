import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import type { BackupEnvelope } from '../../src/domain/backup'

test.use({ timezoneId: 'America/Los_Angeles' })

const appPath = '/study-pace/'
const title = '기출 한 세트씩 풀기'
const firstDay = new Date('2030-01-01T14:59:55Z')
const afterTwoDays = new Date('2030-01-02T15:00:01Z')
const beforeMonthEnd = new Date('2030-01-31T14:59:55Z')
const legacyBackup = new URL('../fixtures/stage1-algebra-backup.json', import.meta.url)

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const metric = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('..')
const day = (page: Page, date: string, state: string) => page.getByRole('cell', { name: `${date} ${state}`, exact: true })
const todayList = (page: Page) => page.getByRole('region', { name: '오늘 할 목표', exact: true })

async function setClock(page: Page, date = firstDay) {
  await page.clock.install({ time: new Date(date.getTime() - 30_000) })
  await page.clock.pauseAt(date)
}

async function returnAt(page: Page, instant: string) {
  await page.clock.setSystemTime(new Date(instant))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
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

function backupBytes(backup: BackupEnvelope) {
  return Buffer.from(JSON.stringify(backup))
}

test('previews recurrence and exceptions, checks and cancels today, and advances on Seoul midnight offline', async ({ page, context }) => {
  await setClock(page)
  await page.goto(appPath)
  await expect(page.getByText('오프라인 사용 준비됨', { exact: true })).toBeVisible()
  await createGoal(page)
  await expect(metric(page, '경쟁자 진행률')).toContainText('0%')
  await expect(page.getByText('첫 예정일이 끝나면 진행돼요', { exact: false })).toBeVisible()
  await expect(page.getByText(/다음 진행.*2030-01-02 00:00/)).toBeVisible()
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
  await page.setViewportSize({ width: 1180, height: 820 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1180)
  await page.setViewportSize({ width: 820, height: 1180 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(820)
  const homeHeadings = await page.getByRole('main').getByRole('heading').allTextContents()
  expect(homeHeadings.filter(label => ['오늘 할 목표', '저장 세트', '분석 세트'].includes(label)))
    .toEqual(['오늘 할 목표', '저장 세트', '분석 세트'])
  for (const label of ['문제 풀이 경쟁', '내 생태계', '보상 포인트']) {
    await expect(heading(page, label)).toHaveCount(0)
  }
  await expect(button(page, '내 보상')).toHaveCount(0)
  await expect(button(page, '학습')).toBeVisible()
  await expect(button(page, '생태계')).toBeVisible()
  await context.setOffline(true)
  await button(page, '완료 체크').tap()
  await expect(button(page, '완료 취소')).toBeVisible()
  await expect(todayList(page).getByText('오늘 완료', { exact: true })).toBeVisible()
  await expect(todayList(page).getByRole('button', { name: title, exact: true })).toBeVisible()
  await page.reload()
  await expect(todayList(page).getByText('오늘 완료', { exact: true })).toBeVisible()
  await button(page, '완료 취소').tap()
  await expect(button(page, '완료 체크')).toBeVisible()
  await expect(todayList(page).getByText('오늘 완료', { exact: true })).toHaveCount(0)
  await page.reload()
  await expect(button(page, '완료 체크')).toBeVisible()
  await button(page, '완료 체크').tap()
  await expect(button(page, '완료 취소')).toBeVisible()
  await button(page, title).tap()
  await expect(metric(page, '꾸준함 점수')).toContainText('100')
  await expect(metric(page, '경쟁자 진행률')).toContainText('0%')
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
  await button(page, '수정').tap()
  const updatedTitle = `${title} (수정)`
  await page.getByLabel('목표명', { exact: true }).fill(updatedTitle)
  await page.getByLabel('제외 날짜', { exact: true }).fill('2030-01-10')
  await button(page, '날짜 제외').tap()
  await button(page, '변경 미리보기').tap()
  await expect(metric(page, '변경 전 예정일')).toContainText('4')
  await expect(metric(page, '변경 후 예정일')).toContainText('3')
  await expect(metric(page, '변경 전 진행률')).toContainText('50%')
  await expect(metric(page, '변경 후 진행률')).toContainText('67%')
  await button(page, '변경 적용').tap()
  await expect(heading(page, updatedTitle)).toBeVisible()
  await expect(day(page, '2030-01-10', '쉬는 날')).toBeVisible()
  await expect(day(page, '2030-01-01', '완료')).toBeVisible()
  await expect(day(page, '2030-01-02', '미실천')).toBeVisible()

  await button(page, '목표 보관').tap()
  await button(page, '보관 확인').tap()
  await expect(page.getByText(/한국 시간 · 보관됨$/)).toBeVisible()
  await button(page, '홈으로').tap()
  const { raw, backup } = await exportBackup(page)
  const { goals, goalChecks, goalScheduleChanges } = backup.data
  expect(backup.backupFormatVersion).toBe(9)
  expect(goals).toHaveLength(1)
  expect(goals![0]).toMatchObject({
    title: updatedTitle, status: 'archived', archivedOn: '2030-01-03', scheduledDates: ['2030-01-01', '2030-01-02', '2030-01-08'],
  })
  expect(goalChecks).toHaveLength(1)
  expect(goalChecks![0]).toMatchObject({ goalId: goals![0].id, date: '2030-01-01', completed: true })
  expect(goalScheduleChanges).toHaveLength(1)
  expect(goalScheduleChanges![0]).toMatchObject({ goalId: goals![0].id, effectiveDate: '2030-01-03' })

  await restoreBackup(page, await readFile(legacyBackup))
  await page.goto(detailURL)
  await expect(page.getByText(/한국 시간 · 보관됨$/)).toBeVisible()
  await expect(page.getByText(goals![0].opponentName, { exact: false }).first()).toBeVisible()

  const fresh = await browser.newContext({ hasTouch: true, timezoneId: 'America/Los_Angeles' })
  try {
    const restored = await fresh.newPage()
    await setClock(restored, afterTwoDays)
    await restored.goto(page.url().split('#')[0])
    await button(restored, '백업·복원').tap()
    await restoreBackup(restored, raw)
    await restored.goto(detailURL)
    await heading(restored, updatedTitle).waitFor()
    await expect(day(restored, '2030-01-01', '완료')).toBeVisible()
    await expect(restored.getByText(goals![0].opponentName, { exact: false }).first()).toBeVisible()
  } finally {
    await fresh.close()
  }
})

test('Seoul month boundary follows today, a re-opened 20-day goal resumes at 25%, and period closure preserves misses', async ({ page, context }) => {
  await setClock(page, beforeMonthEnd)
  await page.goto(appPath)
  await button(page, '장기 목표 경쟁').tap()
  await button(page, '새 목표').tap()
  await page.getByLabel('목표명', { exact: true }).fill('스무 날 연습')
  await page.getByLabel('시작일', { exact: true }).fill('2030-01-31')
  await page.getByLabel('종료일', { exact: true }).fill('2030-02-19')
  for (const weekday of await page.getByRole('group', { name: '반복 요일' }).getByRole('checkbox').all()) await weekday.check()
  await button(page, '예정일 미리보기').tap()
  await expect(heading(page, '실천 예정일').locator('..')).toContainText('총 20일')
  await button(page, '목표 저장').tap()
  await heading(page, '스무 날 연습').waitFor()
  const detailUrl = page.url()
  await expect(day(page, '2030-01-31', '오늘 예정')).toBeVisible()
  await expect(metric(page, '꾸준함 점수')).toContainText('평가 전')
  await expect(page.getByRole('caption')).toHaveText('2030년 1월')
  await button(page, '완료 체크').tap()
  await expect(day(page, '2030-01-31', '완료')).toBeVisible()
  await page.clock.runFor(6_000)
  await expect(page.getByRole('caption')).toHaveText('2030년 2월')
  await expect(day(page, '2030-02-01', '오늘 예정')).toBeVisible()
  await expect(metric(page, '경쟁자 진행률')).toContainText('5%')
  for (const offset of [1, 2, 3, 4]) {
    await returnAt(page, `2030-02-0${offset}T03:00:00Z`)
    await button(page, '완료 체크').tap()
    await expect(day(page, `2030-02-0${offset}`, '완료')).toBeVisible()
  }

  await page.close()
  const returned = await context.newPage()
  await setClock(returned, new Date('2030-02-04T15:00:01Z'))
  await returned.goto(detailUrl)
  await expect(metric(returned, '경쟁자 진행률')).toContainText('25%')
  await expect(returned.getByText(/다음 진행.*2030-02-06 00:00/)).toBeVisible()
  await button(returned, '완료 체크').tap()
  await expect(day(returned, '2030-02-05', '완료')).toBeVisible()

  await returnAt(returned, '2030-02-08T03:00:00Z')
  await expect(metric(returned, '경쟁자 진행률')).toContainText('40%')
  await expect(metric(returned, '꾸준함 점수')).toContainText('75점')
  await button(returned, '완료 체크').tap()
  await expect(metric(returned, '꾸준함 점수')).toContainText('77.78점')
  await expect(metric(returned, '경쟁자 진행률')).toContainText('40%')
  await button(returned, '완료 취소').tap()
  await expect(metric(returned, '꾸준함 점수')).toContainText('75점')
  await returnAt(returned, '2030-02-08T15:00:01Z')
  await expect(metric(returned, '꾸준함 점수')).toContainText('66.67점')

  await returnAt(returned, '2030-02-19T15:00:01Z')
  await expect(metric(returned, '경쟁자 진행률')).toContainText('100%')
  await expect(metric(returned, '꾸준함 점수')).toContainText('30점')
  await expect(returned.getByText('전체 일정 종료', { exact: true })).toBeVisible()
  await expect(returned.getByText(/한국 시간 · 기간 종료$/)).toBeVisible()
  await expect(day(returned, '2030-02-19', '미실천')).toBeVisible()
  await expect(button(returned, '완료 체크')).toHaveCount(0)
})

test('failed check stays unchecked, and a named soft deletion survives old and repeated backups before explicit restoration', async ({ page, context, browser }) => {
  await setClock(page)
  await page.goto(appPath)
  await createGoal(page)
  const detailUrl = page.url()
  await button(page, '홈으로').tap()
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'goalChecks') throw new DOMException('Test quota error', 'QuotaExceededError')
      return put.call(this, value, key)
    }
  })
  await button(page, '완료 체크').tap()
  await expect(page.getByRole('alert')).toContainText('공간이 부족')
  await expect(todayList(page).getByText('오늘 완료', { exact: true })).toHaveCount(0)
  await page.reload()
  await button(page, '완료 체크').tap()
  await expect(todayList(page).getByText('오늘 완료', { exact: true })).toBeVisible()
  const original = (await exportBackup(page)).backup
  const old = { ...original, backupFormatVersion: 8, databaseSchemaVersion: 8, appVersion: '0.12.0' }
  await button(page, '학습').tap()
  await button(page, '장기 목표 경쟁').tap()
  const row = page.getByRole('listitem').filter({ has: button(page, title) })
  await expect(row.getByRole('button', { name: '수정', exact: true })).toBeVisible()
  await row.getByRole('button', { name: '삭제', exact: true }).tap()
  const confirm = page.getByRole('dialog', { name: '목표 삭제' })
  await expect(confirm).toContainText(title)
  await confirm.getByRole('button', { name: '취소', exact: true }).tap()
  await expect(row).toBeVisible()

  const other = await context.newPage()
  await setClock(other)
  await other.goto(detailUrl)
  await expect(button(other, '완료 취소')).toBeVisible()
  // Keep this tab's view stale even if test automation switches window focus.
  await other.evaluate(() => {
    const stop = (event: Event) => event.stopImmediatePropagation()
    window.addEventListener('focus', stop, true)
    window.addEventListener('pageshow', stop, true)
    document.addEventListener('visibilitychange', stop, true)
  })
  await row.getByRole('button', { name: '삭제', exact: true }).tap()
  await confirm.getByRole('button', { name: '삭제 확인', exact: true }).tap()
  await expect(button(page, title)).toHaveCount(0)
  await button(other, '완료 취소').evaluate((element: HTMLButtonElement) => element.click())
  await expect(other.getByRole('alert')).toContainText(/다른 화면|삭제/)
  await other.close()

  await button(page, '홈으로').tap()
  await expect(todayList(page).getByRole('button', { name: title, exact: true })).toHaveCount(0)
  const tombstone = await exportBackup(page)
  expect(tombstone.backup.data.goals![0].deletedAt).toBe(firstDay.getTime())
  expect(tombstone.backup.data.goalChecks).toEqual(original.data.goalChecks)
  await restoreBackup(page, backupBytes(old))
  await button(page, '학습').tap()
  await expect(todayList(page).getByRole('button', { name: title, exact: true })).toHaveCount(0)

  const fresh = await browser.newContext({ hasTouch: true, timezoneId: 'America/Los_Angeles' })
  try {
    const restored = await fresh.newPage()
    await setClock(restored)
    await restored.goto(page.url().split('#')[0])
    await button(restored, '백업·복원').tap()
    await restoreBackup(restored, tombstone.raw)
    await restoreBackup(restored, tombstone.raw)
    await button(restored, '학습').tap()
    await expect(todayList(restored).getByRole('button', { name: title, exact: true })).toHaveCount(0)
    await button(restored, '장기 목표 경쟁').tap()
    await restored.getByText('삭제한 목표', { exact: true }).tap()
    await expect(button(restored, title)).toBeVisible()
    await button(restored, '복원').tap()
    await button(restored, '홈으로').tap()
    await expect(todayList(restored).getByText('오늘 완료', { exact: true })).toBeVisible()
    const recovered = await exportBackup(restored)
    expect(recovered.backup.data.goals).toHaveLength(1)
    expect(recovered.backup.data.goals![0].deletedAt).toBeUndefined()
    expect(recovered.backup.data.goalChecks).toEqual(original.data.goalChecks)
  } finally { await fresh.close() }
})
