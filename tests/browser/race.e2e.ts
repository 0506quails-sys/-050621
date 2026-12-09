import { startPreparedRace } from './raceHelpers'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import type { BackupEnvelope } from '../../src/domain/backup'
import type { RaceSession } from '../../src/domain/race'

const sample = JSON.parse(await readFile(new URL('../../examples/algebra.json', import.meta.url), 'utf8'))
const home = '/study-pace/'
const back = (page: Page) => page.getByRole('button', { name: '뒤로', exact: true })
const resume = (page: Page) => page.getByRole('button', { name: '경쟁 이어하기' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const timer = (page: Page) => page.getByText('내 경과 시간', { exact: true }).locator('..').locator('dd')
const progress = (page: Page) => page.getByRole('progressbar', { name: '경쟁자 완료 문항' })
const notice = (page: Page) => page.locator('.opponent-notice')
const quote = (page: Page) => page.locator('[data-quote-id]:visible')
const countdown = (page: Page) => page.locator('.race-countdown-number')

async function freezeClock(page: Page, fixed: number) {
  await page.clock.install({ time: fixed - 1000 })
  await page.clock.pauseAt(fixed)
}

async function storedRaces(page: Page) {
  return page.evaluate(() => new Promise<RaceSession[]>((resolve, reject) => {
    const open = indexedDB.open('study-pace')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('raceSessions')
      const query = tx.objectStore('raceSessions').getAll()
      tx.oncomplete = () => { db.close(); resolve(query.result) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
}

async function getBackup(page: Page) {
  const download = page.waitForEvent('download')
  await button(page, '백업 내보내기').tap()
  const raw = await readFile(await (await download).path())
  return { raw, backup: JSON.parse(raw.toString()) as BackupEnvelope }
}

async function assertNoResults(page: Page) {
  const rendered = await page.locator('main').evaluate(main => [
    main.textContent,
    ...Array.from(main.querySelectorAll('[title], [aria-label], [aria-description]'), node =>
      ['title', 'aria-label', 'aria-description'].map(attribute => node.getAttribute(attribute)).join(' ')),
  ].join(' '))
  expect(rendered).not.toMatch(/총 풀이 시간|경쟁자 총시간|맞힐 문제|틀릴 문제|모의 정답|모의 정오답|문제별 행동표|행동 구간|원래 풀이 시간|점수 비교|상대 총점|오답 수와 비율/)
}

async function prepare(page: Page, totalSeconds = 30) {
  await page.goto(home)
  await page.getByRole('button', { name: '분석 JSON 등록' }).tap()
  await page.getByLabel('JSON 붙여넣기').fill(JSON.stringify(sample))
  await page.getByRole('button', { name: '입력 검증' }).tap()
  await page.getByRole('textbox', { name: '분', exact: true }).fill(String(Math.floor(totalSeconds / 60)))
  await page.getByRole('textbox', { name: '초', exact: true }).fill(String(totalSeconds % 60))
  await page.getByRole('button', { name: '문제 세트 저장' }).tap()
  await page.getByRole('button', { name: '경쟁자 시뮬레이션 확인', exact: true }).tap()
  await page.getByRole('button', { name: '시뮬레이션 생성' }).tap()
  await expect(page.getByRole('radio')).toHaveCount(3)
  await expect(page.getByText('상대를 선택해 경쟁하세요. 상대의 최종 기록은 경쟁 종료 후 공개됩니다.')).toBeVisible()
  await assertNoResults(page)
  await page.getByRole('radio').nth(1).check()
  await assertNoResults(page)
  const name = await page.getByRole('radio').nth(1).locator('xpath=ancestor::tr').getByRole('rowheader').innerText()
  await page.getByRole('button', { name: '이 상대와 경쟁 준비' }).tap()
  await expect(page.getByRole('heading', { name: '경쟁 계획 저장 완료' })).toBeVisible()
  await expect(page.locator('.intro:visible')).toContainText(name)
  await assertNoResults(page)
  return name
}

test.describe('daily quote and race countdown', () => {
  test.use({ timezoneId: 'UTC' })

  test('keeps the daily quote consistent and starts exactly once after 3→2→1, including across Seoul midnight offline', async ({ page, context }) => {
    const began = Date.parse('2030-01-01T14:59:55Z')
    await freezeClock(page, began)
    await page.goto(home)
    await expect(quote(page)).toBeVisible()
    const initialQuote = (await quote(page).getAttribute('data-quote-id'))!
    expect(initialQuote).toBeTruthy()
    await expect(page.getByText('오프라인 사용 준비됨', { exact: true })).toBeVisible()
    await prepare(page)
    await expect(quote(page)).toHaveAttribute('data-quote-id', initialQuote)
    const [prepared] = await storedRaces(page)
    await context.setOffline(true)

    await button(page, '경쟁 시작').evaluate((element: HTMLButtonElement) => { element.click(); element.click() })
    await expect(countdown(page)).toHaveText('3')
    await expect(quote(page)).toHaveAttribute('data-quote-id', initialQuote)
    await expect(page.getByRole('banner')).toBeHidden()
    await expect(timer(page)).toBeHidden()
    await page.clock.runFor(1000)
    await expect(countdown(page)).toHaveText('2')
    await page.clock.runFor(1000)
    await expect(countdown(page)).toHaveText('1')
    await page.clock.runFor(999)
    expect(await storedRaces(page)).toMatchObject([{ id: prepared.id, status: 'prepared', plan: prepared.plan }])
    expect((await storedRaces(page))[0].startedAt).toBeUndefined()

    await page.clock.runFor(1)
    await expect(heading(page, '경쟁 중')).toBeVisible()
    await expect(timer(page)).toHaveText('00:00')
    await expect(progress(page)).toHaveAttribute('value', '0')
    await expect(quote(page)).toHaveAttribute('data-quote-id', initialQuote)
    await page.clock.runFor(2000)
    await expect(quote(page)).not.toHaveAttribute('data-quote-id', initialQuote)
    const nextQuote = (await quote(page).getAttribute('data-quote-id'))!
    await expect(timer(page)).toHaveText('00:02')
    expect(await storedRaces(page)).toMatchObject([{ id: prepared.id, status: 'running', plan: prepared.plan, startedAt: began + 3000 }])

    await button(page, '학습').tap()
    await expect(quote(page)).toHaveAttribute('data-quote-id', nextQuote)
    await page.reload()
    await expect(quote(page)).toHaveAttribute('data-quote-id', nextQuote)
    await resume(page).tap()
    await expect(quote(page)).toHaveAttribute('data-quote-id', nextQuote)
    await expect(timer(page)).toHaveText('00:02')
  })

  test('cancels on back, reload and hidden tab, rejects a second tab and recovers from a start write failure', async ({ page, context }) => {
    test.setTimeout(45_000)
    const began = Date.parse('2030-01-01T00:00:01Z')
    await freezeClock(page, began)
    await prepare(page)
    const raceUrl = page.url()

    await button(page, '경쟁 시작').tap()
    await expect(countdown(page)).toHaveText('3')
    await page.goBack()
    await expect(countdown(page)).toBeHidden()
    await expect(heading(page, '경쟁 준비')).toBeVisible()
    await expect(page).toHaveURL(raceUrl)
    await page.clock.runFor(3500)
    expect((await storedRaces(page))[0]).toMatchObject({ status: 'prepared' })

    await button(page, '경쟁 시작').tap()
    await expect(countdown(page)).toHaveText('3')
    await page.reload()
    await expect(heading(page, '경쟁 준비')).toBeVisible()
    await page.clock.runFor(3500)
    expect((await storedRaces(page))[0].startedAt).toBeUndefined()

    const second = await context.newPage()
    try {
      await freezeClock(second, began + 7000)
      await second.goto(raceUrl)
      // Exercise lock contention even if this browser automatically hides background tabs.
      for (const tab of [page, second]) await tab.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
        Object.defineProperty(document, 'hidden', { configurable: true, value: false })
      })
      await button(page, '경쟁 시작').evaluate((element: HTMLButtonElement) => element.click())
      await expect(countdown(page)).toHaveText('3')
      await button(second, '경쟁 시작').evaluate((element: HTMLButtonElement) => element.click())
      await expect(second.getByRole('alert')).toBeVisible()
      await expect(countdown(second)).toBeHidden()
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
        Object.defineProperty(document, 'hidden', { configurable: true, value: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await expect(countdown(page)).toBeHidden()
      await page.clock.runFor(3500)
      expect((await storedRaces(page))[0].startedAt).toBeUndefined()
    } finally { await second.close() }

    await page.reload()
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.name === 'raceSessions' && value.status === 'running') throw new DOMException('Test quota error', 'QuotaExceededError')
        return put.call(this, value, key)
      }
      window.addEventListener('restore-race-put', () => { IDBObjectStore.prototype.put = put }, { once: true })
    })
    await button(page, '경쟁 시작').tap()
    await expect(countdown(page)).toHaveText('3')
    await page.clock.runFor(3000)
    await expect(page.getByRole('alert')).toContainText('공간이 부족')
    await expect(heading(page, '경쟁 준비')).toBeVisible()
    expect((await storedRaces(page))[0].startedAt).toBeUndefined()
    await page.evaluate(() => window.dispatchEvent(new Event('restore-race-put')))
    await startPreparedRace(page, true)
    expect(await storedRaces(page)).toMatchObject([{ status: 'running', startedAt: began + 16_500 }])
  })
})

test('starts only after preparation, resumes, fast-forwards, and reveals one result immediately after grading', async ({ page }) => {
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') })
  const opponentName = await prepare(page)
  await page.reload()
  await expect(page.getByRole('heading', { name: '경쟁 계획 저장 완료' })).toBeVisible()
  await expect(page.locator('.intro:visible')).toContainText(opponentName)
  await expect(page.getByText(/예상 시간 00:30/)).toBeVisible()
  await assertNoResults(page)
  const selectedPlan = await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('study-pace')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['raceSessions', 'opponentCandidates'])
      const race = tx.objectStore('raceSessions').index('active').get(1)
      race.onsuccess = () => {
        const candidate = tx.objectStore('opponentCandidates').get(race.result.candidateId)
        tx.oncomplete = () => { db.close(); resolve({ candidate: candidate.result.plan, prepared: race.result.plan }) }
      }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  })) as { candidate: unknown; prepared: unknown }
  expect(selectedPlan.prepared).toEqual(selectedPlan.candidate)
  await page.clock.fastForward(120000)
  await expect(page.getByText('내 경과 시간')).toHaveCount(0)
  await startPreparedRace(page, true)
  await expect(page.getByRole('heading', { name: '경쟁 중' })).toBeVisible()
  await expect(page.getByRole('button', { name: '내 풀이 완료' })).toBeVisible()
  await expect(page.locator('.intro:visible')).toContainText(opponentName)
  await back(page).tap()
  await expect(resume(page)).toBeVisible()
  await page.clock.fastForward(3000)
  await resume(page).tap()
  await expect(page.getByText('내 경과 시간')).toBeVisible()
  await assertNoResults(page)
  await page.getByRole('button', { name: '내 풀이 완료' }).tap()
  await expect(page.getByRole('heading', { name: '채점하기', exact: true })).toBeVisible()
  const opponent = page.getByText('경쟁자 상태', { exact: true }).locator('..').locator('dd')
  await expect(opponent).toHaveText('완료')
  await expect(progress(page)).toHaveAttribute('value', '3')
  expect(await page.locator('.opponent-gauge-fill').evaluate(fill => fill.getAnimations().length)).toBe(0)
  await expect(page.getByText('남은 경쟁자 행동을 빨리감기했습니다.')).toBeVisible()
  await assertNoResults(page)
  const timer = page.getByText('내 경과 시간', { exact: true }).locator('..').locator('dd')
  const frozen = await timer.innerText()
  const draft = page.getByLabel('오답 문항 번호')
  await draft.fill('3-1')
  await page.getByRole('button', { name: '채점 초안 저장' }).tap()
  await expect(page.getByText('채점 초안이 저장되었습니다.')).toBeVisible()
  await page.reload()
  await expect(draft).toHaveValue('3-1')
  await expect(timer).toHaveText(frozen)
  await expect(opponent).toHaveText('완료')
  await assertNoResults(page)
  await draft.fill('3-1, 3-1')
  await page.getByRole('button', { name: '채점 확정' }).tap()
  await expect(page.getByRole('alert')).toContainText('중복')
  await draft.fill('3-1')
  await page.getByRole('button', { name: '채점 확정' }).tap()
  await expect(page.getByRole('heading', { name: '경쟁 결과' })).toBeVisible()
  await expect(page.getByText(/경쟁자 빨리감기 적용 · 원래 풀이 시간/)).toBeVisible()
  await expect(page.getByRole('columnheader', { name: opponentName, exact: true })).toBeVisible()
  const times = await page.getByRole('row', { name: /완료 시간/ }).getByRole('cell').allTextContents()
  expect(times).toHaveLength(2)
  expect(times.every(value => /^\d+:\d{2}$/.test(value))).toBe(true)
  await expect(page.getByRole('row', { name: /오답 수와 비율/ })).toContainText('1/3')
  await page.reload()
  await expect(page.getByRole('heading', { name: '경쟁 결과' })).toBeVisible()
  await back(page).tap()
  await page.getByRole('button', { name: '경쟁 기록' }).tap()
  await expect(page.getByRole('button', { name: sample.title, exact: true })).toHaveCount(1)
  await page.getByRole('button', { name: sample.title, exact: true }).tap()
  await expect(page.getByRole('heading', { name: '경쟁 결과' })).toBeVisible()
  await back(page).tap()
  await back(page).tap()
  await page.getByRole('button', { name: sample.title, exact: true }).tap()
  await page.getByRole('button', { name: '경쟁자 시뮬레이션 확인', exact: true }).tap()
  await expect(page.getByText(/반영한 경쟁: 정상 완료 기록 1회/)).toBeVisible()
  await expect(page.getByText('현재 적용 방식: 전체 시간 보정')).toBeVisible()
  await expect(page.getByText('난이도별 시간 구분 없이 공통 보정')).toBeVisible()
  await page.getByRole('button', { name: '시뮬레이션 생성' }).tap()
  await expect(page.getByRole('radio')).toHaveCount(3)
  await expect(page.getByText('후보를 저장하는 중…')).toBeHidden()
  await page.getByRole('radio').first().check()
  await page.getByLabel('새 후보에 개인화 사용').click()
  await expect(page.getByLabel('새 후보에 개인화 사용')).not.toBeChecked()
  await expect(page.getByText(/보관된 정상 완료 기록 1회/)).toBeVisible()
  await expect(page.getByText('현재 적용 방식: 초기 기준')).toBeVisible()
  await expect(page.getByRole('table', { name: '난이도별 개인화' })).toContainText('80% · 같은 난이도 10문제 중 평균 약 8문제')
  await page.getByRole('button', { name: '시뮬레이션 생성' }).tap()
  await expect(page.getByRole('radio')).toHaveCount(3)
  await expect(page.getByText('후보를 저장하는 중…')).toBeHidden()
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '이 상대와 경쟁 준비' })).toBeDisabled()
  await back(page).tap()
  await back(page).tap()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '백업 내보내기' }).tap()
  const { data } = JSON.parse(await readFile(await (await download).path(), 'utf8'))
  expect(data.raceSessions).toHaveLength(1)
  const [race] = data.raceSessions
  expect(race.opponentPlanExposed).toBe(false)
  expect(race.plan).toEqual(selectedPlan.candidate)
  expect(race.opponentFastForwarded).toBe(true)
  expect(race.result.opponent.seconds).toBe(race.plan.totalSeconds)
  expect((race.finishedAt - race.startedAt) / 1000).toBeLessThan(race.plan.totalSeconds)
  expect(data.opponentCandidates).toHaveLength(3)
  expect(data.opponentCandidates.some((item: { id: string }) => item.id === race.candidateId)).toBe(false)
  expect(race.plan.questions).toHaveLength(3)
  const profiles = data.opponentCandidates.map((item: { plan: { personalization: { enabled: boolean; model: { sampleCount: number } } } }) =>
    item.plan.personalization)
  expect(profiles.filter((item: { enabled: boolean; model: { sampleCount: number } }) => !item.enabled && item.model.sampleCount === 1))
    .toHaveLength(3)
})

test('the opponent can complete without ending the user and cancellation is recorded', async ({ page }) => {
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') })
  await prepare(page)
  await startPreparedRace(page, true)
  await expect(page.getByRole('button', { name: '내 풀이 완료' })).toBeVisible()
  await page.clock.fastForward(60000)
  await expect(page.getByText('경쟁자 상태', { exact: true }).locator('..')).toContainText('완료')
  await expect(page.getByRole('button', { name: '내 풀이 완료' })).toBeEnabled()
  page.once('dialog', dialog => dialog.dismiss())
  await button(page, '경쟁 포기').tap()
  await expect(page.getByRole('button', { name: '내 풀이 완료' })).toBeVisible()
  page.once('dialog', dialog => dialog.accept())
  await button(page, '경쟁 포기').tap()
  await expect(page.getByRole('heading', { name: '중단된 경쟁' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '경쟁 결과' })).toHaveCount(0)
})


test('uses wall-clock boundaries, then refreshes the displayed time on focus and freezes it on completion', async ({ page }) => {
  const base = Date.parse('2030-01-01T00:00:00Z')
  await page.clock.install({ time: base })
  await page.clock.pauseAt(base + 1000)
  await prepare(page)
  await startPreparedRace(page, true)
  const timer = page.getByText('내 경과 시간', { exact: true }).locator('..').locator('dd')
  await expect(timer).toHaveText('00:00')
  await page.clock.fastForward(59_999)
  await expect(timer).toHaveText('00:59')
  await page.clock.runFor(1)
  await expect(timer).toHaveText('01:00')
  await page.clock.setSystemTime(base + 69_350)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(timer).toHaveText('01:05')
  await page.getByRole('button', { name: '내 풀이 완료' }).tap()
  await expect(page.getByRole('heading', { name: '채점하기' })).toBeVisible()
  await page.clock.fastForward(2500)
  await expect(timer).toHaveText('01:05')
})

test('the opponent gauge fills linearly from its visible level and holds that level while paused', async ({ page }) => {
  const startedAt = Date.parse('2030-01-01T00:00:01Z')
  await freezeClock(page, startedAt - 3000)
  await page.addInitScript(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args)
      // Keep the real transition available for samples even on busy browser workers.
      if (this.classList.contains('opponent-gauge-fill')) animation.playbackRate = 0.02
      return animation
    }
  })
  await prepare(page, 30)
  const finishes = await page.evaluate(() => new Promise<number[]>((resolve, reject) => {
    const open = indexedDB.open('study-pace')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('raceSessions')
      const active = tx.objectStore('raceSessions').index('active').get(1)
      tx.oncomplete = () => {
        db.close()
        resolve(active.result.plan.questions.map(({ completedAtSeconds }: { completedAtSeconds: number }) => Math.ceil(completedAtSeconds * 1000)))
      }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  await startPreparedRace(page, true)
  const gauge = page.locator('.opponent-gauge')
  const fill = page.locator('.opponent-gauge-fill')
  const fillWidth = () => fill.evaluate(element => element.getBoundingClientRect().width)
  await expect(progress(page)).toHaveAttribute('value', '0')
  await expect(gauge).toHaveCSS('height', '32px')
  const trackWidth = await gauge.evaluate(element => element.clientWidth)
  await page.clock.runFor(finishes[0] - 1)
  expect(await fillWidth()).toBe(0)
  await page.clock.runFor(1)
  await expect(progress(page)).toHaveAttribute('value', '1')
  await expect(page.getByText('상대 완료 1/3문제 · 33.3%', { exact: true })).toBeVisible()
  const linear = await fill.evaluate(element => {
    const [animation] = element.getAnimations()
    const timing = animation.effect!.getTiming()
    animation.pause()
    const widths = [0, 125, 250, 375].map(time => {
      animation.currentTime = time
      return element.getBoundingClientRect().width
    })
    animation.currentTime = 125
    animation.play()
    return { duration: timing.duration, widths }
  })
  expect(linear.duration).toBe(500)
  linear.widths.forEach((width, index) => expect(Math.abs(width - trackWidth * index / 12)).toBeLessThan(2))

  await button(page, '잠시 중단').tap()
  await expect(heading(page, '일시정지 중')).toBeVisible()
  const held = await fillWidth()
  await page.clock.fastForward(600_000)
  expect(await fillWidth()).toBeCloseTo(held, 1)
  await button(page, '이어하기').tap()
  await expect(heading(page, '경쟁 중')).toBeVisible()
  await expect.poll(fillWidth).toBeGreaterThan(held)

  await page.clock.runFor(finishes[1] - finishes[0])
  await expect(progress(page)).toHaveAttribute('value', '2')
  const retargeted = await fill.evaluate(element => {
    const [animation] = element.getAnimations()
    animation.pause()
    animation.currentTime = 0
    return element.getBoundingClientRect().width
  })
  expect(retargeted).toBeGreaterThanOrEqual(held - 1)
  expect(retargeted).toBeLessThan(trackWidth / 3)

  await back(page).tap()
  await page.clock.runFor(finishes[2] - finishes[1])
  await resume(page).tap()
  await expect(progress(page)).toHaveAttribute('value', '3')
  expect(await fill.evaluate(element => element.getAnimations().length)).toBe(0)
  expect(await fillWidth()).toBeCloseTo(trackWidth, 0)
})

test('30 seconds of running and 20 more count as 50 across a ten-minute pause, offline reload and paused backup', async ({ page, context, browser }) => {
  const startedAt = Date.parse('2030-01-01T00:00:01Z')
  const pausedAt = startedAt + 30_000
  const resumedAt = pausedAt + 10 * 60_000
  await freezeClock(page, startedAt - 3000)
  await page.addInitScript(() => {
    const original = crypto.getRandomValues.bind(crypto)
    crypto.getRandomValues = array => array instanceof Uint32Array && array.length === 3 ? array.fill(13) : original(array)
  })
  await prepare(page, 90)
  await expect(page.getByText('오프라인 사용 준비됨', { exact: true })).toBeVisible()
  await context.setOffline(true)
  await startPreparedRace(page, true)
  await expect(timer(page)).toHaveText('00:00')
  await page.clock.fastForward(30_000)
  await expect(timer(page)).toHaveText('00:30')
  const pausedProgress = await progress(page).getAttribute('value')
  const pausedOpponent = await page.getByText('경쟁자 상태', { exact: true }).locator('..').locator('dd').innerText()
  await button(page, '잠시 중단').tap()
  await expect(heading(page, '일시정지 중')).toBeVisible()
  const raceUrl = page.url()

  await page.clock.fastForward(10 * 60_000)
  await expect(timer(page)).toHaveText('00:30')
  await expect(progress(page)).toHaveAttribute('value', pausedProgress!)
  await expect(page.getByText('경쟁자 상태', { exact: true }).locator('..').locator('dd')).toHaveText(pausedOpponent)
  await expect(button(page, '내 풀이 완료')).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)
  await page.reload()
  await expect(heading(page, '일시정지 중')).toBeVisible()
  await expect(timer(page)).toHaveText('00:30')
  await button(page, '학습').tap()
  await expect(button(page, '이어하기')).toBeVisible()
  const saved = await getBackup(page)
  expect(saved.backup.backupFormatVersion).toBe(11)
  const original = saved.backup.data.raceSessions![0]
  expect(original).toMatchObject({
    status: 'paused', startedAt, activeKey: 1,
    timing: { version: 1, activeMilliseconds: 30_000, pausedAt },
  })
  expect(original.result).toBeUndefined()
  await button(page, sample.title).tap()
  await button(page, '경쟁자 시뮬레이션 확인').tap()
  await expect(button(page, '이 상대와 경쟁 준비')).toHaveCount(0)
  await expect(resume(page)).toBeVisible()

  const fresh = await browser.newContext({ hasTouch: true, acceptDownloads: true })
  try {
    const restored = await fresh.newPage()
    await freezeClock(restored, resumedAt)
    await restored.goto(new URL(home, raceUrl).href)
    await button(restored, '백업·복원').tap()
    await restored.getByLabel('백업 JSON 파일 선택').setInputFiles({
      name: 'paused-race.json', mimeType: 'application/json', buffer: saved.raw,
    })
    await button(restored, '복원 확인').tap()
    await button(restored, '복원 실행').tap()
    await expect(heading(restored, '복원 완료')).toBeVisible()
    await restored.goto(raceUrl)
    await expect(heading(restored, '일시정지 중')).toBeVisible()
    await expect(timer(restored)).toHaveText('00:30')
    await expect(progress(restored)).toHaveAttribute('value', pausedProgress!)
  } finally {
    await fresh.close()
  }

  await page.close()
  const reopened = await context.newPage()
  await freezeClock(reopened, resumedAt)
  await reopened.goto(new URL(home, raceUrl).href)
  await expect(button(reopened, '이어하기')).toBeVisible()
  // Commit the clock-only update a second tab could make after the home screen reads the pause.
  await reopened.evaluate(id => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('study-pace')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('raceSessions', 'readwrite')
      const store = tx.objectStore('raceSessions')
      const get = store.get(id)
      get.onsuccess = () => {
        const race = get.result
        store.put({ ...race, revision: race.revision + 1, clock: { ...race.clock, observedAt: Date.now() } })
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), original.id)
  await button(reopened, '이어하기').tap()
  await expect(heading(reopened, '경쟁 중')).toBeVisible()
  expect(reopened.url()).toBe(raceUrl)
  await expect(timer(reopened)).toHaveText('00:30')
  await expect(progress(reopened)).toHaveAttribute('value', pausedProgress!)
  await expect(notice(reopened)).toHaveCount(0)
  await reopened.clock.runFor(20_000)
  await expect(timer(reopened)).toHaveText('00:50')
  await expect(progress(reopened)).not.toHaveAttribute('value', pausedProgress!)
  await button(reopened, '내 풀이 완료').tap()
  await expect(heading(reopened, '채점하기')).toBeVisible()
  await reopened.clock.fastForward(1000)
  await expect(timer(reopened)).toHaveText('00:50')
  await reopened.getByLabel('오답 문항 번호').fill('3-1')
  await button(reopened, '채점 확정').tap()
  await expect(heading(reopened, '경쟁 결과')).toBeVisible()
  await expect(reopened.getByRole('row', { name: /완료 시간/ }).getByRole('cell').first()).toHaveText('00:50')
  await button(reopened, '메인 화면으로').tap()
  const finished = (await getBackup(reopened)).backup.data.raceSessions!
  expect(finished).toHaveLength(1)
  expect(finished[0]).toMatchObject({
    id: original.id, status: 'completed', userElapsedSeconds: 50, opponentFastForwarded: true,
    timing: { version: 1, activeMilliseconds: 50_000 },
    userCompletedAt: resumedAt + 20_000, result: { user: { seconds: 50 }, opponent: { seconds: original.plan.totalSeconds } },
  })
  expect(finished[0].plan).toEqual(original.plan)
})

test('failed pause remains running, repeated pauses keep their time, and a stale second tab cannot resume twice', async ({ page, context }) => {
  const startedAt = Date.parse('2030-01-01T00:00:01Z')
  await freezeClock(page, startedAt - 3000)
  await prepare(page, 90)
  await startPreparedRace(page, true)
  await expect(heading(page, '경쟁 중')).toBeVisible()
  await page.clock.fastForward(10_000)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'raceSessions' && value.status === 'paused') throw new DOMException('Test quota error', 'QuotaExceededError')
      return put.call(this, value, key)
    }
  })
  await button(page, '잠시 중단').tap()
  await expect(page.getByRole('alert')).toContainText('공간이 부족')
  await expect(heading(page, '경쟁 중')).toBeVisible()
  await page.clock.fastForward(5000)
  await expect(timer(page)).toHaveText('00:15')
  await page.reload()
  await expect(heading(page, '경쟁 중')).toBeVisible()
  await expect(timer(page)).toHaveText('00:15')
  const clickTwice = (element: HTMLButtonElement) => { element.click(); element.click() }
  await button(page, '잠시 중단').evaluate(clickTwice)
  await expect(heading(page, '일시정지 중')).toBeVisible()

  const other = await context.newPage()
  await freezeClock(other, startedAt + 15_000)
  await other.goto(page.url())
  await expect(heading(other, '일시정지 중')).toBeVisible()
  // Deliberately keep this view stale to exercise the write guard.
  await other.evaluate(() => {
    const stop = (event: Event) => event.stopImmediatePropagation()
    window.addEventListener('focus', stop, true)
    window.addEventListener('pageshow', stop, true)
    document.addEventListener('visibilitychange', stop, true)
  })
  await button(page, '이어하기').evaluate(clickTwice)
  await expect(heading(page, '경쟁 중')).toBeVisible()
  await button(other, '이어하기').evaluate(clickTwice)
  await expect(other.getByRole('alert')).toContainText('다른 화면')
  await expect(heading(other, '경쟁 중')).toBeVisible()
  await other.close()
  await page.clock.fastForward(4000)
  await expect(timer(page)).toHaveText('00:19')
  await button(page, '잠시 중단').tap()
  await expect(heading(page, '일시정지 중')).toBeVisible()
  await page.clock.fastForward(20_000)
  await expect(timer(page)).toHaveText('00:19')
  page.once('dialog', dialog => dialog.accept())
  await button(page, '경쟁 포기').tap()
  await expect(heading(page, '중단된 경쟁')).toBeVisible()
  await page.reload()
  await expect(heading(page, '중단된 경쟁')).toBeVisible()
  await button(page, '메인 화면으로').tap()
  await expect(button(page, '이어하기')).toHaveCount(0)
  await expect(resume(page)).toHaveCount(0)
  const cancelled = (await getBackup(page)).backup.data.raceSessions!
  expect(cancelled).toHaveLength(1)
  expect(cancelled[0].status).toBe('cancelled')
  expect(cancelled[0].result).toBeUndefined()
})
