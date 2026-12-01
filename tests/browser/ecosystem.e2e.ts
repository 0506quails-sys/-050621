import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import type { BackupEnvelope } from '../../src/domain/backup'

const appPath = '/study-pace/'
const bird = '박새'
const sample = await readFile(new URL('../../examples/algebra.json', import.meta.url), 'utf8')
const problemTitle: string = JSON.parse(sample).title
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const visibleText = (page: Page, text: string | RegExp) => page.getByText(text, { exact: typeof text === 'string' }).filter({ visible: true })

async function openEcosystem(page: Page) {
  await button(page, '생태계').tap()
  await heading(page, '내 생태계').waitFor()
}

async function openShop(page: Page) {
  await button(page, '상점').tap()
  await heading(page, bird).waitFor()
}

function purchase(page: Page, species = bird) {
  return page.getByRole('listitem').filter({ has: heading(page, species) }).getByRole('button', { name: '구매하기', exact: true })
}

async function seedTwoWins(page: Page) {
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'))
  await button(page, '새 문제 세트').tap()
  await page.getByLabel('JSON 붙여넣기').fill(sample)
  await button(page, '입력 검증').tap()
  await page.getByRole('textbox', { name: '분', exact: true }).fill('0')
  await page.getByRole('textbox', { name: '초', exact: true }).fill('30')
  await button(page, '문제 세트 저장').tap()

  for (let i = 0; i < 2; i++) {
    if (i) await button(page, problemTitle).tap()
    await button(page, '경쟁자 시뮬레이션 확인').tap()
    if (i === 0) await button(page, '시뮬레이션 생성').tap()
    await page.getByRole('radio').first().check()
    await button(page, '이 상대와 경쟁 준비').tap()
    await button(page, '경쟁 시작').tap()
    if (i === 0) {
      await openEcosystem(page)
      await page.clock.runFor(1_000)
      await button(page, '학습').tap()
      await button(page, '경쟁 이어하기').tap()
      await expect(page.getByText('내 경과 시간', { exact: true }).locator('..')).toContainText('00:01')
    }
    await button(page, '내 풀이 완료').tap()
    await page.getByLabel('오답이 없으며 전부 정답임을 확인합니다').check()
    await button(page, '채점 확정').tap()
    await expect(visibleText(page, '승리 보상 +5P')).toBeVisible()
    await button(page, '메인 화면으로').tap()
  }
  await expect(heading(page, '보유 포인트 10P')).toBeVisible()
}

async function exportBackup(page: Page) {
  const downloaded = page.waitForEvent('download')
  await button(page, '백업 내보내기').tap()
  const raw = await readFile(await (await downloaded).path())
  return { raw, data: (JSON.parse(raw.toString()) as BackupEnvelope).data }
}

async function restoreBackup(page: Page, raw: Buffer) {
  await page.getByLabel('백업 JSON 파일 선택').setInputFiles({
    name: 'synthetic-ecosystem-backup.json', mimeType: 'application/json', buffer: raw,
  })
  await expect(visibleText(page, '복원 준비됨')).toBeVisible()
  await button(page, '복원 확인').tap()
  await button(page, '복원 실행').tap()
  await heading(page, '복원 완료').waitFor()
}

test('ecosystem habitat displays on mobile and rest mode hides purchase and points controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(appPath)
  await openEcosystem(page)
  await openShop(page)
  await expect(purchase(page)).toBeDisabled()
  await expect(purchase(page, '직박구리')).toBeDisabled()
  await button(page, '휴식 보기').tap()
  await expect(button(page, '감상 끝내기')).toBeVisible()
  await expect(button(page, '상점')).toHaveCount(0)
  await expect(page.getByLabel(/보유 포인트/)).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await button(page, '감상 끝내기').tap()
  await expect(button(page, '상점')).toBeVisible()
  await button(page, '풍경').tap()
  const scenery = page.getByRole('region', { name: '생태계 풍경', exact: true })
  await expect(scenery).toBeVisible()
  for (const habitat of ['해안', '바다', '숲']) {
    await button(page, habitat).tap()
    await expect(scenery).toBeVisible()
  }
})

test('two tabs spend one shared reward once and habitat placement survives offline reload and backup restore', async ({
  page, context, browser,
}) => {
  await page.goto(appPath)
  await expect(visibleText(page, '오프라인 사용 준비됨')).toBeVisible()
  await seedTwoWins(page)
  const home = page.url()
  const unspent = await exportBackup(page)
  await openEcosystem(page)
  const habitat = page.url()
  const other = await context.newPage()
  await other.goto(habitat)
  await heading(other, '내 생태계').waitFor()
  await Promise.all([page, other].map(openShop))
  await Promise.all([page, other].map(async tab => {
    await expect(purchase(tab)).toBeEnabled()
    await purchase(tab).tap()
    await heading(tab, '구매 확인').waitFor()
  }))
  await context.setOffline(true)
  await Promise.all([page, other].map(tab => button(tab, '구매 확정').evaluate((element: HTMLButtonElement) => {
    element.click()
    element.click()
  })))
  await Promise.all([page, other].map(tab =>
    expect(tab.getByLabel('보유 포인트 0P', { exact: true })).toBeVisible()))
  await expect.poll(async () => {
    const notices = await Promise.all([page, other].map(tab => visibleText(tab, '박새 구매했습니다. 숲에 배치했어요.').count()))
    return notices.reduce((total, count) => total + count, 0)
  }).toBe(1)
  await other.close()
  await page.reload()
  await expect(button(page, bird)).toHaveCount(1)
  await openShop(page)
  await expect(purchase(page)).toBeDisabled()
  await page.reload()

  await page.reload()
  await expect.poll(() => button(page, bird).locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
  await button(page, bird).tap()
  await expect(heading(page, bird)).toBeVisible()
  const position = () => button(page, bird).getAttribute('style')
  const beforeMove = await position()
  await button(page, '내 생물').tap()
  await button(page, '위치 옮기기').tap()
  const plot = button(page, '배치할 위치 선택')
  const bounds = (await plot.boundingBox())!
  await plot.tap({ position: { x: bounds.width * .8, y: bounds.height * .7 } })
  await button(page, '오른쪽으로').tap()
  await button(page, '위치 확정').tap()
  await expect.poll(position).not.toBe(beforeMove)
  await button(page, '내 생물').tap()
  await button(page, '보관하기').tap()
  await expect(visibleText(page, /보관 중/)).toBeVisible()
  await button(page, '풍경').tap()
  await expect(button(page, bird)).toHaveCount(0)
  await button(page, '내 생물').tap()
  await button(page, '다시 배치').tap()
  await button(page, '위치 확정').tap()
  await expect(button(page, bird)).toHaveCount(1)
  await page.reload()
  await expect(button(page, bird)).toHaveCount(1)

  await page.goto(home)
  const spent = await exportBackup(page)
  expect(spent.data.creatures).toHaveLength(1)
  const creature = spent.data.creatures![0]
  expect(creature).toMatchObject({ placed: true, position: { x: expect.any(Number), y: expect.any(Number) } })
  expect(spent.data.rewards?.filter(record => record.kind === 'creature')).toEqual([
    expect.objectContaining({ creatureId: creature.id, points: 10 }),
  ])
  await button(page, '백업·복원').tap()
  await restoreBackup(page, unspent.raw)
  await restoreBackup(page, spent.raw)
  await page.goto(home)
  await expect(heading(page, '보유 포인트 0P')).toBeVisible()
  await openEcosystem(page)
  await expect(button(page, bird)).toHaveCount(1)

  const fresh = await browser.newContext({ hasTouch: true, acceptDownloads: true })
  try {
    const restored = await fresh.newPage()
    await restored.goto(home)
    await button(restored, '백업·복원').tap()
    await restoreBackup(restored, spent.raw)
    await restored.goto(home)
    await expect(heading(restored, '보유 포인트 0P')).toBeVisible()
    const restoredBackup = await exportBackup(restored)
    expect(restoredBackup.data.creatures).toEqual(spent.data.creatures)
    await openEcosystem(restored)
    await expect(button(restored, bird)).toHaveCount(1)
  } finally {
    await fresh.close()
  }
})
