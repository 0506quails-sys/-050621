import { startPreparedRace } from './raceHelpers'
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
  await button(page, '분석 JSON 등록').tap()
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
    await startPreparedRace(page, true)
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

function formerCatalogForest(raw: Buffer) {
  const snapshot = JSON.parse(raw.toString()) as BackupEnvelope
  snapshot.appVersion = '0.10.0'
  snapshot.backupFormatVersion = 6
  snapshot.databaseSchemaVersion = 6
  const sets = [
    ...snapshot.data.problemSets,
    ...(snapshot.data.raceSessions ?? []).map(race => race.plan.problemSet),
    ...(snapshot.data.opponentCandidates ?? []).map(candidate => candidate.plan.problemSet),
  ]
  for (const set of sets) {
    if (set.sourceType === 'manual') throw new Error('Expected an analyzed set in this legacy fixture')
    delete set.sourceType
  }
  for (const race of snapshot.data.raceSessions ?? []) delete race.timing

  const template = snapshot.data.creatures![0]
  const debit = snapshot.data.rewards!.find(record => record.kind === 'creature')!
  const [victory] = snapshot.data.raceSessions!
  const creatures = snapshot.data.creatures = [] as NonNullable<BackupEnvelope['data']['creatures']>
  const rewards: NonNullable<BackupEnvelope['data']['rewards']> = snapshot.data.rewards!.filter(record => record.kind !== 'creature')
  snapshot.data.rewards = rewards
  const raceSessions = snapshot.data.raceSessions!
  for (let index = 0; index < 8; index++) {
    const purchaseId = `synthetic-crowd-${index}`
    const id = `creature:${purchaseId}`
    creatures.push({ ...template, id, purchaseId })
    rewards.push({ id, kind: 'creature', creatureId: id, points: 10, at: debit.at, speciesId: template.speciesId })
    for (let win = 0; win < 2; win++) {
      const raceId = `synthetic-crowd-win-${index}-${win}`
      raceSessions.push({ ...victory, id: raceId })
      rewards.push({ id: `win:${raceId}`, kind: 'win', points: 5, raceId })
    }
  }
  snapshot.scope.creatureCount = creatures.length
  snapshot.scope.raceSessionCount = raceSessions.length
  snapshot.scope.rewardRecordCount = rewards.length
  return Buffer.from(JSON.stringify(snapshot))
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

test('recovers a missing detail image with its display image and a missing display image with fallback art', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ serviceWorkers: 'block', hasTouch: true })
  try {
    const page = await context.newPage()
    await page.route('**/art/creatures/detail/tit.webp', route => route.abort())
    await page.route('**/art/creatures/bulbul.webp', route => route.abort())
    await page.goto(new URL(appPath, baseURL).href)
    await openEcosystem(page)
    await openShop(page)
    const card = (name: string) => page.getByRole('listitem').filter({ has: heading(page, name) })
    await expect(card('직박구리').locator('img')).toHaveAttribute('src', /\/art\/creature-unavailable\.svg$/)
    await card(bird).getByRole('button', { name: '자세히 보기', exact: true }).tap()
    const display = page.getByRole('dialog', { name: '생물 상세', exact: true }).locator('img')
    await expect(display).toHaveAttribute('src', /\/art\/creatures\/tit\.webp$/)
    expect(await display.evaluate(async (image: HTMLImageElement) => { await image.decode(); return image.naturalWidth }))
      .toBeGreaterThan(0)
  } finally { await context.close() }
})

test('two tabs spend one shared reward once and habitat placement survives offline reload and backup restore', async ({
  page, context, browser,
}) => {
  test.setTimeout(45_000)
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'))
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
    const review = tab.getByRole('region', { name: '구매 확인', exact: true })
    await expect(review).toContainText('10P 사용')
    await expect(review).toContainText('구매 후 0P')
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
  await expect.poll(() => button(page, bird).locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
  await expect(button(page, bird).locator('img')).toHaveAttribute('src', /\/art\/creatures\/tit\.webp$/)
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
    expect.objectContaining({ creatureId: creature.id, points: 10, catalogVersion: 3 }),
  ])
  await button(page, '백업·복원').tap()
  await restoreBackup(page, unspent.raw)
  await restoreBackup(page, spent.raw)
  await page.goto(home)
  await openEcosystem(page)
  await expect(page.getByLabel('보유 포인트 0P', { exact: true })).toBeVisible()
  await expect(button(page, bird)).toHaveCount(1)

  const fresh = await browser.newContext({ hasTouch: true, acceptDownloads: true })
  try {
    const restored = await fresh.newPage()
    await restored.goto(home)
    await button(restored, '백업·복원').tap()
    await restoreBackup(restored, spent.raw)
    await restored.goto(home)
    const restoredBackup = await exportBackup(restored)
    expect(restoredBackup.data.creatures).toEqual(spent.data.creatures)
    await openEcosystem(restored)
    await expect(restored.getByLabel('보유 포인트 0P', { exact: true })).toBeVisible()
    await expect(button(restored, bird)).toHaveCount(1)
    await openShop(restored)
    const ownership = restored.getByRole('combobox', { name: '보유 여부', exact: true })
    await ownership.selectOption({ label: '보유 중' })
    await expect(heading(restored, bird)).toBeVisible()
    await expect(heading(restored, '직박구리')).toHaveCount(0)

    await restored.goto(home)
    await button(restored, '백업·복원').tap()
    const legacy = formerCatalogForest(spent.raw)
    await restoreBackup(restored, legacy)
    await restoreBackup(restored, legacy)
    await button(restored, '학습').tap()
    await openEcosystem(restored)
    await expect(restored.getByLabel('보유 포인트 0P', { exact: true })).toBeVisible()
    await expect(button(restored, bird)).toHaveCount(8)
    await button(restored, '내 생물').tap()
    await expect(heading(restored, bird)).toHaveCount(9)
    await button(restored, '도감').tap()
    await expect(visibleText(restored, /수집한 종류 1\s*\/\s*\d+종/)).toBeVisible()
    await button(restored, '학습').tap()
    const merged = await exportBackup(restored)
    const creatureDebits = merged.data.rewards!.filter(record => record.kind === 'creature')
    expect(creatureDebits.filter(record => record.points === 10 && record.catalogVersion === undefined)).toHaveLength(8)
    expect(creatureDebits.filter(record => record.points === 10 && record.catalogVersion === 3)).toHaveLength(1)
  } finally {
    await fresh.close()
  }
})

const grades = [
  { label: '일반', price: 10 },
  { label: '특별', price: 20 },
  { label: '희귀', price: 40 },
  { label: '영웅', price: 70 },
  { label: '전설', price: 110 },
]
const habitats = ['숲', '해안', '바다']

test('searches, filters and sorts the catalog, and previews motion for each grade on a tablet without spending', async ({ page }) => {
  await page.goto(appPath)
  await openEcosystem(page)
  await openShop(page)
  const shop = page.getByRole('region', { name: '생태계 상점', exact: true })
  const cards = shop.getByRole('listitem')
  const query = shop.getByRole('searchbox', { name: '생물 이름 검색', exact: true })
  const grade = shop.getByRole('combobox', { name: '등급', exact: true })
  const habitat = shop.getByRole('combobox', { name: '서식지', exact: true })
  const reorder = shop.getByRole('combobox', { name: '정렬', exact: true })
  const affordability = shop.getByRole('checkbox', { name: '구매 가능한 생물만', exact: true })
  const ownership = shop.getByRole('combobox', { name: '보유 여부', exact: true })
  const balance = page.getByLabel('보유 포인트 0P', { exact: true })
  const prices = async () => (await shop.locator('li').getByText(/^\d+P$/).allTextContents()).map(price => Number(price.slice(0, -1)))

  await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(60)
  await reorder.selectOption({ label: '높은 가격순' })
  await expect.poll(prices).toEqual([...(await prices())].sort((a, b) => b - a))
  const allPrices = [...new Set(await prices())].sort((a, b) => a - b)
  expect(allPrices).toEqual(grades.map(entry => entry.price))
  await reorder.selectOption({ label: '낮은 가격순' })
  await expect.poll(prices).toEqual([...(await prices())].sort((a, b) => a - b))
  await query.fill(bird)
  await expect(cards).toHaveCount(1)
  await expect(cards.first().getByRole('heading', { name: bird, exact: true })).toBeVisible()
  await query.fill('')
  await affordability.check()
  await expect(cards).toHaveCount(0)
  await affordability.uncheck()
  await ownership.selectOption({ label: '보유 중' })
  await expect(cards).toHaveCount(0)
  await ownership.selectOption({ label: '미보유' })
  await expect.poll(() => cards.count()).toBeGreaterThanOrEqual(60)

  for (const viewport of [{ width: 820, height: 1180 }, { width: 1180, height: 820 }]) {
    await page.setViewportSize(viewport)
    for (const [index, entry] of grades.entries()) {
      await habitat.selectOption({ label: habitats[index % habitats.length] })
      await grade.selectOption({ label: entry.label })
      const representative = cards.first()
      await expect(representative.getByText(`${entry.price}P`, { exact: true })).toBeVisible()
      const name = await representative.getByRole('heading').innerText()
      const source = await representative.locator('img').getAttribute('src')
      expect(source).toMatch(/\/art\/creatures\/[a-z-]+\.webp$/)
      await representative.getByRole('button', { name: '자세히 보기', exact: true }).tap()

      const detail = page.getByRole('dialog', { name: '생물 상세', exact: true })
      const motion = detail.locator('.eco-detail-art img')
      await expect(detail.getByRole('heading', { name, exact: true })).toBeVisible()
      await expect(motion).toHaveAttribute('src', source!.replace('/art/creatures/', '/art/creatures/detail/'))
      await expect(detail.getByText(`${entry.price}P`, { exact: true })).toBeVisible()
      await expect.poll(() => motion.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
      await expect.poll(() => motion.evaluate(image => getComputedStyle(image).animationName)).not.toBe('none')
      await expect(detail.getByRole('button', { name: '구매하기', exact: true })).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)
      if (index === 0) {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await expect(motion).toHaveCSS('animation-name', 'none')
        await page.emulateMedia({ reducedMotion: 'no-preference' })
      }
      await detail.getByRole('button', { name: '상세 닫기', exact: true }).tap()
      await expect(detail).toHaveCount(0)
      await expect(balance).toBeVisible()
    }
  }

  await button(page, '도감').tap()
  await expect(heading(page, '생물 도감')).toBeVisible()
  await expect(visibleText(page, /수집한 종류 0\s*\/\s*\d+종/)).toBeVisible()
  await expect(balance).toBeVisible()
})
