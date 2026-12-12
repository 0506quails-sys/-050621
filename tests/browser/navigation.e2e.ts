import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import type { BackupEnvelope } from '../../src/domain/backup'

const sample = await readFile(new URL('../../examples/algebra.json', import.meta.url), 'utf8')
const backup = new URL('../fixtures/stage1-algebra-backup.json', import.meta.url)

const backButton = (page: Page) => page.getByRole('button', { name: '뒤로', exact: true })
const registerButton = (page: Page) => page.getByRole('button', { name: '분석 JSON 등록' })
const simulationButton = (page: Page) => page.getByRole('button', { name: '경쟁자 시뮬레이션 확인' })
const restoreButton = (page: Page) => page.getByRole('button', { name: '백업·복원' })

async function fillRegistration(page: Page) {
  await registerButton(page).tap()
  await page.getByLabel('JSON 붙여넣기').fill(sample)
  await page.getByRole('button', { name: '입력 검증' }).tap()
  await page.getByRole('textbox', { name: '분', exact: true }).fill('8')
  await page.getByLabel('초', { exact: true }).fill('12')
}

test('keeps an unsaved registration through app and browser history', async ({ page }) => {
  await page.goto('/study-pace/')
  await expect(backButton(page)).toHaveCount(0)
  await fillRegistration(page)
  await backButton(page).tap()
  await expect(registerButton(page)).toBeVisible()
  await page.goForward()
  await expect(page.getByLabel('JSON 붙여넣기')).toHaveValue(sample)
  await expect(page.getByRole('textbox', { name: '분', exact: true })).toHaveValue('8')
  await page.goBack()
  await expect(registerButton(page)).toBeVisible()
  await registerButton(page).tap()
  await expect(page.getByLabel('초', { exact: true })).toHaveValue('12')
  await expect(page.getByText('검증을 통과했습니다.')).toBeVisible()
})

test('a direct in-app link goes to the list without leaving to the prior document', async ({ page }) => {
  await page.goto('/study-pace/?earlier=1')
  await page.goto('/study-pace/#/simulation/missing-id')
  await expect(page.getByText('문제 세트를 찾을 수 없습니다.', { exact: false })).toBeVisible()
  await backButton(page).tap()
  await expect(page).toHaveURL(/\/study-pace\/$/)
  await expect(registerButton(page)).toBeVisible()
  await expect(backButton(page)).toHaveCount(0)
})

test('keeps a restore preview and does not write when navigating back', async ({ page }) => {
  await page.goto('/study-pace/')
  await restoreButton(page).tap()
  await page.getByLabel('백업 JSON 파일 선택').setInputFiles({
    name: 'synthetic-backup.json', mimeType: 'application/json', buffer: await readFile(backup),
  })
  await expect(page.getByText('복원 준비됨')).toBeVisible()
  await page.getByLabel('백업의 설정도 적용').check()
  await backButton(page).tap()
  await expect(page.getByRole('heading', { name: '아직 등록한 문제 세트가 없어요' })).toBeVisible()
  await restoreButton(page).tap()
  await expect(page.getByText('복원 준비됨')).toBeVisible()
  await expect(page.getByLabel('백업의 설정도 적용')).toBeChecked()
})

test('candidate choices survive navigation and expected time is kept without changing the problem set', async ({ page }) => {
  await page.goto('/study-pace/')
  await fillRegistration(page)
  await page.getByRole('button', { name: '문제 세트 저장' }).tap()
  await expect(page.getByRole('heading', { name: '문제 세트 상세' })).toBeVisible()
  await simulationButton(page).tap()
  await expect(page.getByRole('textbox', { name: '분', exact: true })).toHaveValue('8')
  await page.getByRole('button', { name: '시뮬레이션 생성' }).tap()
  const table = page.getByRole('table', { name: '상대 후보' })
  await expect(table).toBeVisible()
  const initial = await table.getByRole('rowheader').allTextContents()
  await page.getByRole('textbox', { name: '분', exact: true }).fill('9')
  await expect(page.getByText(/이전 입력 기준/)).toBeVisible()
  await expect(page.getByRole('button', { name: '이 상대와 경쟁 준비' })).toBeDisabled()
  expect(await table.getByRole('rowheader').allTextContents()).toEqual(initial)
  await backButton(page).tap()
  await expect(page.getByRole('heading', { name: '문제 세트 상세' })).toBeVisible()
  await expect(page.getByText(/08:12/)).toBeVisible()
  await simulationButton(page).tap()
  await expect(page.getByRole('textbox', { name: '분', exact: true })).toHaveValue('9')
  expect(await table.getByRole('rowheader').allTextContents()).toEqual(initial)
  await page.getByRole('button', { name: '시뮬레이션 생성' }).tap()
  await expect(page.getByText(/이전 입력 기준/)).toHaveCount(0)
  await expect(table.getByRole('radio')).toHaveCount(3)
  await expect(page.getByRole('textbox', { name: '분', exact: true })).toHaveValue('9')
  await expect(page.getByRole('textbox', { name: '초', exact: true })).toHaveValue('12')
  await backButton(page).tap()
  await backButton(page).tap()
  await expect(registerButton(page)).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '백업 내보내기' }).tap()
  const data = JSON.parse(await readFile(await (await download).path(), 'utf8')) as BackupEnvelope
  expect(Object.keys(data.data).sort()).toEqual(['appSettings', 'creatures', 'goalChecks', 'goalScheduleChanges', 'goals', 'opponentCandidates', 'problemSets', 'raceSessions', 'rewards'])
  expect(data.data.problemSets[0].defaultExpectedSeconds).toBe(492)
  expect(data.data.opponentCandidates?.map(candidate => candidate.plan.expectedSeconds)).toEqual([552, 552, 552])
})

test('browser Back during a pending registration cannot create duplicate writes', async ({ page }) => {
  await page.goto('/study-pace/')
  await page.getByRole('heading', { name: '아직 등록한 문제 세트가 없어요' }).waitFor()
  await fillRegistration(page)
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('study-pace')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const transaction = db.transaction('problemSets', 'readwrite')
    let released = false
    window.addEventListener('release-test-write', () => { released = true }, { once: true })
    const hold = () => {
      if (!released) transaction.objectStore('problemSets').get('pending-test').onsuccess = hold
    }
    transaction.oncomplete = () => db.close()
    hold()
  })
  await page.getByRole('button', { name: '문제 세트 저장' }).tap()
  await expect(backButton(page)).toBeDisabled()
  await page.goBack()
  await expect(registerButton(page)).toBeDisabled()
  await page.evaluate(() => window.dispatchEvent(new Event('release-test-write')))
  await expect(page.getByRole('button', { name: '대수 연습 1' })).toHaveCount(1)
  await expect(registerButton(page)).toBeEnabled()
  await page.reload()
  await expect(page.getByRole('button', { name: '대수 연습 1' })).toHaveCount(1)
})

test('candidate and personalization tables stay readable and show bird names without numbers after repeated generation', async ({ page }) => {
  await page.goto('/study-pace/')
  await fillRegistration(page)
  await page.getByRole('button', { name: '문제 세트 저장' }).tap()
  await simulationButton(page).tap()
  await expect(page.getByText('기록이 없어 초기 기준 사용')).toBeVisible()
  await expect(page.getByRole('table', { name: '난이도별 개인화' })).toContainText('기준과 같음')
  await page.getByRole('button', { name: '시뮬레이션 생성' }).tap()
  const table = page.getByRole('table', { name: '상대 후보' })
  await expect(table.getByRole('columnheader')).toHaveText(['선택', '이름', '컨디션'])
  const names = table.getByRole('rowheader')
  const generate = page.getByRole('button', { name: '시뮬레이션 생성' })
  for (let round = 0; round < 4; round++) {
    if (round > 0) await generate.tap()
    await expect(table.getByRole('radio', { checked: true })).toHaveCount(0)
    await expect(names).toHaveCount(3)
    for (const name of await names.allTextContents()) expect(name).toMatch(/^[가-힣]+$/)
    await table.getByRole('radio').first().check()
  }
  const original = await names.allTextContents()
  for (const row of await table.locator('tbody tr').all()) {
    const values = await row.getByRole('cell').allTextContents()
    expect(values).toEqual([expect.stringMatching(/^선택(?:됨)?$/), expect.stringMatching(/^컨디션(매우 좋음|좋음|보통|나쁨|매우 나쁨)$/)])
  }
  await expect(page.getByText(/시드|알고리즘 v/)).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(820)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(table.locator('tbody tr').first()).toHaveCSS('display', 'grid')
  await expect(table.locator('tbody').getByText('컨디션', { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.reload()
  await expect(names).toHaveCount(3)
  expect(await names.allTextContents()).toEqual(original)
  await expect(table.getByRole('radio').first()).toBeChecked()
})
