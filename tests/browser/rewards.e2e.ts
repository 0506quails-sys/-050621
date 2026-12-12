import { startPreparedRace } from './raceHelpers'
import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { BackupEnvelope } from '../../src/domain/backup'
import type { RaceSession } from '../../src/domain/race'

const url = '/study-pace/'
const sample = await readFile(new URL('../../examples/algebra.json', import.meta.url), 'utf8')
const title: string = JSON.parse(sample).title
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const item = (page: Page, name: string) => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: new RegExp(name) }) })
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)

async function openEcosystem(page: Page, balance: number) {
  await button(page, '생태계').click()
  await expect(page.getByLabel(`보유 포인트 ${balance}P`, { exact: true })).toBeVisible()
  await expect(button(page, '내 보상')).toHaveCount(0)
}

async function prepare(page: Page) {
  await button(page, '분석 JSON 등록').click()
  await page.getByLabel('JSON 붙여넣기').fill(sample)
  await button(page, '입력 검증').click()
  await page.getByRole('textbox', { name: '분', exact: true }).fill('0')
  await page.getByRole('textbox', { name: '초', exact: true }).fill('30')
  await button(page, '문제 세트 저장').click()
  await button(page, '경쟁자 시뮬레이션 확인').click()
  await button(page, '시뮬레이션 생성').click()
  await page.getByRole('radio').first().check()
  await button(page, '이 상대와 경쟁 준비').click()
  await expect(heading(page, '경쟁 계획 저장 완료')).toBeVisible()
}

async function backup(page: Page) {
  const download = page.waitForEvent('download')
  await button(page, '백업 내보내기').click()
  return readFile(await (await download).path())
}

test('keeps score history, ecosystem points and legacy redemptions after removing the custom rewards screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'))
  await page.goto(url + '#/rewards')
  await expect(heading(page, '문제 세트')).toBeVisible()
  await page.goto(url)
  await openEcosystem(page, 0)
  await noOverflow(page)
  await button(page, '학습').click()
  await prepare(page)
  await startPreparedRace(page, true)
  await button(page, '내 풀이 완료').click()
  await page.getByLabel('오답이 없으며 전부 정답임을 확인합니다').check()
  await button(page, '채점 확정').click()
  await expect(page.getByText('승리 보상 +5P')).toBeVisible()
  const total = await page.getByRole('row', { name: /총점/ }).getByRole('cell').allTextContents()
  expect(total.every(score => /\.\d\d$/.test(score))).toBe(true)
  await noOverflow(page)
  await button(page, '메인 화면으로').click()
  await expect(heading(page, '문제 세트')).toBeVisible()
  const saved = JSON.parse((await backup(page)).toString()) as BackupEnvelope
  expect(saved.data.rewards?.map(entry => entry.kind)).toEqual(['win'])
  await button(page, '경쟁 기록').click()
  const record = item(page, title)
  await expect(record.getByText('승리', { exact: true })).toBeVisible()
  await expect(record).toContainText(`내 총점 ${total[0]}`)
  await expect(record).toContainText(`상대 총점 ${total[1]}`)
  await expect(record.locator('time')).toHaveAttribute('datetime', /T/)
  await noOverflow(page)
  await button(page, title).click()
  await page.reload()
  await expect(page.getByText('승리 보상 +5P')).toBeVisible()
  await button(page, '메인 화면으로').click()
  await openEcosystem(page, 5)
  await button(page, '상점').click()
  await expect(item(page, '박새').getByRole('button', { name: '구매하기' })).toBeDisabled()
  await button(page, '학습').click()
  await button(page, '백업·복원').click()
  const legacyRecords = [
    { id: 'item:synthetic-legacy', kind: 'item', name: '영화 한 편 보기', points: 3, revision: 1, deleted: false },
    { id: 'goal', kind: 'goal', itemId: 'item:synthetic-legacy' },
    { id: 'exchange:synthetic-legacy', kind: 'exchange', itemId: 'item:synthetic-legacy', name: '영화 한 편 보기', points: 3,
      at: Date.parse(saved.exportedAt) },
  ] as const
  saved.data.rewards!.push(...legacyRecords)
  saved.scope.rewardRecordCount = saved.data.rewards!.length
  for (let count = 0; count < 2; count++) {
    await page.getByLabel('백업 JSON 파일 선택').setInputFiles({
      name: 'legacy-reward-fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)),
    })
    await button(page, '복원 확인').click()
    await button(page, '복원 실행').click()
    await expect(heading(page, '복원 완료')).toBeVisible()
  }
  await button(page, '뒤로').click()
  await openEcosystem(page, 2)
  await button(page, '학습').click()
  const restored = JSON.parse((await backup(page)).toString()) as BackupEnvelope
  expect(restored.data.rewards).toEqual(expect.arrayContaining([...legacyRecords]))
  expect(restored.data.rewards).toHaveLength(4)
})

test('a tablet shows live opponent events once and silently catches up after leaving or reloading', async ({ page }) => {
  // Seed 13 for the sample and 30-second target includes a stall on the first question.
  await page.addInitScript(() => {
    const original = crypto.getRandomValues.bind(crypto)
    crypto.getRandomValues = array => array instanceof Uint32Array && array.length === 3 ? array.fill(13) : original(array)
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'))
  await page.goto(url)
  await prepare(page)
  await startPreparedRace(page, true)
  await expect(heading(page, '경쟁 중')).toBeVisible()
  const plan = await page.evaluate(() => new Promise<RaceSession['plan']>((resolve, reject) => {
    const open = indexedDB.open('study-pace')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('raceSessions')
      const active = transaction.objectStore('raceSessions').index('active').get(1)
      transaction.oncomplete = () => { db.close(); resolve(active.result.plan) }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  }))
  expect(plan.questions[0].stallSeconds).toBeGreaterThan(0)
  const opponent = page.getByRole('region', { name: '상대 진행 상황' })
  await page.clock.runFor(Math.ceil(plan.questions[0].solvingSeconds * 1000))
  await expect(opponent.getByText('상대가 잠시 고민 중')).toBeVisible()
  await page.clock.runFor(Math.ceil(plan.questions[0].stallSeconds * 1000))
  const notification = opponent.getByText(/1번 문제를 완료했어/)
  await expect(notification).toBeVisible()
  await expect(notification).toHaveCSS('animation-name', 'none')
  const gauge = opponent.locator('.opponent-gauge')
  const fill = gauge.locator('.opponent-gauge-fill')
  const gaugeWidth = await gauge.evaluate(element => element.clientWidth)
  const fillWidth = await fill.evaluate(element => ({ width: element.getBoundingClientRect().width, motions: element.getAnimations().length }))
  expect(fillWidth.motions).toBe(0)
  expect(Math.abs(fillWidth.width - gaugeWidth / 3)).toBeLessThan(2)
  await noOverflow(page)
  await page.reload()
  await expect(opponent.getByText('상대 완료 1/3문제 · 33.3%', { exact: true })).toBeVisible()
  await expect(notification).toHaveCount(0)
  await button(page, '뒤로').click()
  await expect(button(page, '경쟁 이어하기')).toBeVisible()
  await page.clock.runFor(Math.ceil((plan.questions[1].completedAtSeconds - plan.questions[0].completedAtSeconds) * 1000))
  await button(page, '경쟁 이어하기').click()
  await expect(opponent.getByText('상대에게 마지막 한 문제가 남았어요')).toBeVisible()
  await expect(opponent.getByText(/번 문제를 완료했어/)).toHaveCount(0)
  await page.clock.runFor(Math.ceil((plan.totalSeconds - plan.questions[1].completedAtSeconds) * 1000))
  await expect(opponent.getByText(/정확도까지 채점한 뒤 승패가 결정돼요/)).toBeVisible()
  await expect(button(page, '내 풀이 완료')).toBeEnabled()
  page.once('dialog', dialog => dialog.accept())
  await button(page, '경쟁 포기').click()
  await button(page, '메인 화면으로').click()
  await button(page, '경쟁 기록').click()
  await expect(item(page, title).getByText('중단', { exact: true })).toBeVisible()
  await expect(item(page, title).getByText(/총점/)).toHaveCount(0)
})
