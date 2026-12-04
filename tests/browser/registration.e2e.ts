import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

const sampleJson = readFileSync(new URL('../../examples/algebra.json', import.meta.url), 'utf8')
const sample = JSON.parse(sampleJson)

test('registers and reloads at a repository path and downloads a consistent backup', async ({ page }) => {
  const external: string[] = []
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== 'http://127.0.0.1:4173') external.push(request.url())
  })
  await page.goto('/study-pace/')
  await expect(page.getByText('아직 등록한 문제 세트가 없어요')).toBeVisible()
  await page.getByRole('button', { name: '분석 JSON 등록' }).tap()
  await page.getByLabel('JSON 붙여넣기').fill(sampleJson)
  await page.getByRole('button', { name: '입력 검증' }).tap()
  const preview = page.getByRole('region', { name: '검증 결과' })
  await expect(preview.getByRole('heading', { name: sample.title })).toBeVisible()
  await expect(preview.getByRole('row', { name: /3-1/ })).toContainText('04:00')
  await expect(page.getByLabel('분', { exact: true })).toHaveValue('')
  await page.getByLabel('분', { exact: true }).fill('8')
  await page.getByLabel('초', { exact: true }).fill('12')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: '문제 세트 저장' }).tap()
  await expect(page.getByRole('heading', { name: '문제 세트 상세' })).toBeVisible()
  await expect(page.getByText(/08:12/)).toBeVisible()

  async function downloadBackup() {
    const downloaded = page.waitForEvent('download')
    await page.getByRole('button', { name: '백업 내보내기' }).tap()
    const file = await downloaded
    expect(file.suggestedFilename()).toMatch(/^study-pace-backup-.*\.json$/)
    return JSON.parse(await readFile(await file.path(), 'utf8'))
  }

  await page.getByRole('button', { name: '뒤로', exact: true }).tap()
  const before = await downloadBackup()
  await page.reload()
  await page.getByRole('button', { name: sample.title }).tap()
  await expect(page.getByText(/08:12/)).toBeVisible()
  await expect(page.getByRole('row', { name: /3-1/ })).toContainText('지수함수, 방정식')
  await page.screenshot({ path: test.info().outputPath('tablet-detail.png'), fullPage: true })
  await page.getByRole('button', { name: '뒤로', exact: true }).tap()
  const after = await downloadBackup()
  expect(after.data).toEqual(before.data)
  expect(after).toMatchObject({ backupFormatVersion: 10, scope: { problemSetCount: 1, appSettingsCount: 1 } })
  expect(after.data.problemSets[0]).toMatchObject({
    id: expect.any(String), createdAt: expect.any(String), updatedAt: expect.any(String),
    defaultExpectedSeconds: 492, questions: sample.questions,
  })
  expect(external).toEqual([])
})

test('checks uploaded JSON content and renders supplied titles as text', async ({ page }) => {
  await page.goto('/study-pace/')
  await page.getByRole('button', { name: '분석 JSON 등록' }).tap()
  const fileInput = page.getByLabel('JSON 파일 선택', { exact: true })
  await fileInput.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{broken') })
  await expect(page.getByRole('alert')).toContainText('JSON 문법')
  await expect(page.getByRole('button', { name: '문제 세트 저장' })).toBeDisabled()
  const title = '<img src=x onerror="alert(1)">'
  await fileInput.setInputFiles({ name: 'valid.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...sample, title })) })
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  await expect(page.locator('main img')).toHaveCount(0)
})
