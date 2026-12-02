import { readFile, stat } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import type { BackupEnvelope } from '../../src/domain/backup'

const fixture = new URL('../fixtures/stage1-algebra-backup.json', import.meta.url)

async function openRestore(page: Page) {
  await page.goto('/study-pace/')
  await page.getByRole('button', { name: '백업·복원' }).tap()
  await expect(page.getByRole('heading', { name: '백업·복원' })).toBeVisible()
}

async function chooseFile(page: Page, contents: string | Buffer) {
  await page.getByLabel('백업 JSON 파일 선택').setInputFiles({
    name: 'synthetic-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(contents),
  })
}

async function confirm(page: Page) {
  await page.getByRole('button', { name: '복원 확인' }).tap()
  await page.getByRole('heading', { name: '선택한 내용으로 복원할까요?' }).waitFor()
}

async function finish(page: Page) {
  await confirm(page)
  await page.getByRole('button', { name: '복원 실행' }).tap()
  await expect(page.getByRole('heading', { name: '복원 완료' })).toBeVisible()
}

async function download(page: Page) {
  const promise = page.waitForEvent('download')
  await page.getByRole('button', { name: '백업 내보내기' }).tap()
  const file = await promise
  const path = await file.path()
  expect((await stat(path)).size).toBeGreaterThan(0)
  return { raw: await readFile(path), filename: file.suggestedFilename() }
}

test('restores the original v1 file and skips the downloaded file on reimport', async ({ page }) => {
  const baseline = await readFile(fixture)
  await openRestore(page)
  await chooseFile(page, baseline)
  await expect(page.getByText('복원 준비됨')).toBeVisible()
  expect((JSON.parse((await download(page)).raw.toString()) as BackupEnvelope).data.problemSets).toHaveLength(0)
  await page.getByLabel('백업의 설정도 적용').check()
  await finish(page)
  await expect(page.getByText(/추가 1개/)).toBeVisible()
  const current = await download(page)
  expect(current.filename).toMatch(/^study-pace-backup-.*\.json$/)
  expect(JSON.parse(current.raw.toString()).data).toEqual({
    ...JSON.parse(baseline.toString()).data, raceSessions: [], opponentCandidates: [], rewards: [],
    goals: [], goalChecks: [], goalScheduleChanges: [], creatures: [],
  })
  await chooseFile(page, current.raw)
  await expect(page.getByText('동일하여 건너뜀', { exact: true }).locator('..')).toContainText('1개')
  await confirm(page)
  await page.getByRole('button', { name: '복원 실행' }).evaluate(button => {
    const submit = button as HTMLButtonElement
    submit.click()
    submit.click()
  })
  await expect(page.getByText(/추가 0개.*동일하여 건너뜀 1개/)).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: '뒤로', exact: true }).tap()
  await expect(page.getByRole('button', { name: '대수 연습 1' })).toHaveCount(1)
  await page.getByRole('button', { name: '대수 연습 1' }).tap()
  await expect(page.getByText(/08:12/)).toBeVisible()
  await expect(page.getByRole('row', { name: /3-1/ })).toContainText('지수함수, 방정식')
})

test('shows differences at tablet size, cancels safely, then applies the selected conflict as text', async ({ page }) => {
  const original = await readFile(fixture)
  const changed = JSON.parse(original.toString()) as BackupEnvelope
  const title = '<img src=x onerror="alert(1)">'
  const [originalSet] = changed.data.problemSets
  if (originalSet.sourceType === 'manual') throw new Error('Expected the legacy analyzed fixture')
  originalSet.title = title
  originalSet.defaultExpectedSeconds = 600
  originalSet.questions[0].concepts = ['가상 수정 개념']

  await openRestore(page)
  await chooseFile(page, original)
  await finish(page)
  await chooseFile(page, JSON.stringify(changed))
  await expect(page.getByLabel('‘대수 연습 1’ 충돌 처리')).toHaveValue('keep')
  await expect(page.getByText(title, { exact: true })).toBeVisible()
  await expect(page.locator('main img:not(.home-landscape img)')).toHaveCount(0)
  await page.getByText('변경된 문항 비교').tap()
  await expect(page.getByRole('row', { name: /지수법칙.*가상 수정 개념/ })).toBeVisible()
  await expect(page.getByText('10:00', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByLabel('‘대수 연습 1’ 충돌 처리').selectOption('replace')
  await expect(page.getByText('바꾸기 예정', { exact: true }).locator('..')).toContainText('1개')
  await confirm(page)
  await page.getByRole('button', { name: '복원 취소' }).tap()
  await expect(page.getByRole('heading', { name: '복원 미리보기' })).toHaveCount(0)
  expect(JSON.parse((await download(page)).raw.toString()).data.problemSets[0].title).toBe('대수 연습 1')

  await chooseFile(page, JSON.stringify(changed))
  await page.getByLabel('‘대수 연습 1’ 충돌 처리').selectOption('replace')
  await finish(page)
  await expect(page.getByText(/바꾼 항목 1개/)).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: '뒤로', exact: true }).tap()
  await expect(page.getByRole('button', { name: title })).toBeVisible()
  await expect(page.locator('main img:not(.home-landscape img)')).toHaveCount(0)
})

test('refreshes a stale preview after another tab restores and keeps the first tab’s copy', async ({ page, context }) => {
  const original = await readFile(fixture)
  const other = JSON.parse(original.toString()) as BackupEnvelope
  other.data.problemSets[0].title = '다른 탭의 가상 백업'
  const second = await context.newPage()
  await openRestore(page)
  await openRestore(second)
  await chooseFile(page, original)
  await chooseFile(second, JSON.stringify(other))
  await expect(second.getByText('추가 예정', { exact: true }).locator('..')).toContainText('1개')
  await finish(page)
  await confirm(second)
  await second.getByRole('button', { name: '복원 실행' }).tap()
  await expect(second.getByRole('alert')).toContainText('미리보기 이후 현재 데이터가 바뀌었습니다')
  await expect(second.getByLabel('‘대수 연습 1’ 충돌 처리')).toHaveValue('keep')
  await finish(second)
  await expect(second.getByText(/현재 내용 유지 1개/)).toBeVisible()
  await second.reload()
  await second.getByRole('button', { name: '뒤로', exact: true }).tap()
  await expect(second.getByRole('button', { name: '대수 연습 1' })).toHaveCount(1)
  await expect(second.getByRole('button', { name: other.data.problemSets[0].title })).toHaveCount(0)
})

test('rejects registration JSON and preserves existing data after a forced quota failure', async ({ page }) => {
  const original = await readFile(fixture)
  await openRestore(page)
  await chooseFile(page, original)
  await finish(page)
  const before = await download(page)
  await chooseFile(page, '{"schemaVersion":1,"questions":[]}')
  await expect(page.getByRole('alert')).toContainText('분석 JSON 등록')
  await expect(page.getByRole('heading', { name: '복원 미리보기' })).toHaveCount(0)
  const adding = JSON.parse(original.toString()) as BackupEnvelope
  adding.data.problemSets[0].id = 'synthetic-quota-fixture'
  await chooseFile(page, JSON.stringify(adding))
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (value, key) {
      if (this.name === 'problemSets') throw new DOMException('Test quota error', 'QuotaExceededError')
      return add.call(this, value, key)
    }
  })
  await confirm(page)
  await page.getByRole('button', { name: '복원 실행' }).tap()
  await expect(page.getByRole('alert')).toContainText('공간이 부족')
  expect(JSON.parse((await download(page)).raw.toString()).data).toEqual(JSON.parse(before.raw.toString()).data)
})
