import { startPreparedRace } from './raceHelpers'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { extname, resolve } from 'node:path'
import { chromium, expect, test as base, type Page } from '@playwright/test'

const prefix = '/-050621/'
const sample = await readFile(new URL('../../examples/algebra.json', import.meta.url), 'utf8')
const sampleTitle: string = JSON.parse(sample).title
const mime: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json',
}

const test = base.extend<{ site: { url: string; publish: (label: string, broken?: boolean) => void; original: string } }>({
  site: async ({}, use) => {
    const worker = await readFile('dist/sw.js', 'utf8')
    const html = await readFile('dist/index.html', 'utf8')
    const hash = (value: string) => createHash('sha256').update(value).digest('hex')
    const original = /"build":"([^"]+)"/.exec(worker)![1]
    let servedWorker = worker
    let servedHtml = html
    let broken = false
    const server = createServer(async (request, response) => {
      const pathname = new URL(request.url!, 'http://localhost').pathname
      if (!pathname.startsWith(prefix)) { response.writeHead(404).end(); return }
      const file = pathname.slice(prefix.length) || 'index.html'
      if (broken && file.endsWith('.css')) { response.writeHead(503).end(); return }
      try {
        const data = file === 'sw.js' ? servedWorker : file === 'index.html' ? servedHtml : await readFile(resolve('dist', file))
        response.writeHead(200, { 'content-type': mime[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(data)
      } catch {
        response.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Missing</h1>')
      }
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Test server did not start')
    try {
      await use({ url: `http://127.0.0.1:${address.port}${prefix}`, original,
        publish(label, missing = false) {
          servedHtml = html.replace('</head>', `<meta name="test-release" content="${label}"></head>`)
          servedWorker = worker.replace(original, label).replace(hash(html), hash(servedHtml))
          broken = missing
        } })
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
  },
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const ready = (page: Page) => page.getByText('오프라인 사용 준비됨', { exact: true })

async function registerProblem(page: Page) {
  await button(page, '분석 JSON 등록').click()
  await page.getByLabel('JSON 붙여넣기').fill(sample)
  await button(page, '입력 검증').click()
  await page.getByRole('textbox', { name: '분', exact: true }).fill('0')
  await page.getByRole('textbox', { name: '초', exact: true }).fill('30')
  await button(page, '문제 세트 저장').click()
  await expect(heading(page, '문제 세트 상세')).toBeVisible()
}

async function prepareRace(page: Page) {
  await button(page, '경쟁자 시뮬레이션 확인').click()
  await button(page, '시뮬레이션 생성').click()
  await page.getByRole('radio').first().check()
  await button(page, '이 상대와 경쟁 준비').click()
  await expect(heading(page, '경쟁 계획 저장 완료')).toBeVisible()
}

async function gradeRace(page: Page) {
  await expect(heading(page, '채점하기')).toBeVisible()
  await page.getByLabel('오답 문항 번호').fill('3-1')
  await button(page, '채점 확정').click()
  await expect(heading(page, '경쟁 결과')).toBeVisible()
}

async function getBackup(page: Page) {
  const download = page.waitForEvent('download')
  await button(page, '백업 내보내기').click()
  return readFile(await (await download).path())
}

async function controllerBuild(page: Page) {
  return page.evaluate(() => new Promise<string>(resolve => {
    const channel = new MessageChannel()
    channel.port1.onmessage = ({ data }) => { channel.port1.close(); resolve(data.build) }
    navigator.serviceWorker.controller?.postMessage('STATUS', [channel.port2])
  }))
}

async function checkForUpdate(page: Page) {
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
}

test('project-path PWA loads and completes an offline race, personalization and backup round trip', async ({ context, page, request, site }) => {
  const startedAt = Date.parse('2030-01-01T00:00:04Z')
  await page.clock.install({ time: startedAt - 4000 })
  await page.clock.pauseAt(startedAt - 3000)
  await page.goto(site.url)
  await expect(ready(page)).toBeVisible()
  const url = new URL(await page.locator('link[rel="manifest"]').getAttribute('href') ?? '', site.url)
  const manifest = await (await request.get(url.href)).json()
  expect(manifest.display).toBe('standalone')
  for (const entry of [manifest.id, manifest.start_url, manifest.scope]) expect(new URL(entry, url).href).toBe(site.url)
  expect(manifest.icons.map((icon: { purpose: string }) => icon.purpose)).toContain('maskable')
  for (const icon of manifest.icons) {
    const response = await request.get(new URL(icon.src, url).href)
    expect(response.ok()).toBe(true)
    const png = await response.body()
    const size = Number(icon.sizes.split('x')[0])
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size])
  }
  expect(await page.evaluate(async () => ({ scope: (await navigator.serviceWorker.ready).scope,
    script: navigator.serviceWorker.controller?.scriptURL }))).toEqual({ scope: site.url, script: site.url + 'sw.js' })
  await context.setOffline(true)
  await page.reload()
  await expect(ready(page)).toBeVisible()
  expect(await page.evaluate(async () => {
    const response = await fetch('assets/missing.js')
    return [response.status, response.headers.get('content-type')]
  })).toEqual([404, null])
  await registerProblem(page)
  await prepareRace(page)
  await startPreparedRace(page, true)
  await expect(heading(page, '경쟁 중')).toBeVisible()
  const raceUrl = page.url()
  await page.close()
  const reopened = await context.newPage()
  await reopened.goto(raceUrl)
  await reopened.clock.setSystemTime(startedAt + 5000)
  await reopened.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(heading(reopened, '경쟁 중')).toBeVisible()
  await expect(reopened.getByText('내 경과 시간', { exact: true }).locator('..')).toContainText('00:05')
  await button(reopened, '내 풀이 완료').click()
  await gradeRace(reopened)
  await expect(reopened.getByText(/경쟁자 빨리감기 적용/)).toBeVisible()
  await reopened.goto(site.url + '#/')
  await expect(heading(reopened, '문제 세트')).toBeVisible()
  await button(reopened, '경쟁 기록').click()
  await button(reopened, sampleTitle).click()
  await expect(heading(reopened, '경쟁 결과')).toBeVisible()
  await reopened.goto(site.url + '#/')
  await button(reopened, sampleTitle).click()
  await button(reopened, '경쟁자 시뮬레이션 확인').click()
  await expect(reopened.getByText('반영한 경쟁: 정상 완료 기록 1회')).toBeVisible()
  await reopened.goto(site.url + '#/')
  const backup = await getBackup(reopened)
  expect(JSON.parse(backup.toString()).data.raceSessions[0].plan.questions).toHaveLength(3)

  await button(reopened, '백업·복원').click()
  await reopened.getByLabel('백업 JSON 파일 선택').setInputFiles({ name: 'offline-fixture.json', mimeType: 'application/json', buffer: backup })
  await button(reopened, '복원 확인').click()
  await button(reopened, '복원 실행').click()
  await expect(heading(reopened, '복원 완료')).toBeVisible()
  await expect(reopened.getByText(/경쟁 기록 · 추가 0개 · 바꾼 항목 0개 · 동일 1개/)).toBeVisible()
})

test('explicit update protects tabs, active races and drafts, preserves plans and survives a broken release', async ({ context, page, site }) => {
  await page.goto(site.url)
  await expect(ready(page)).toBeVisible()
  await registerProblem(page)
  await prepareRace(page)
  await page.evaluate(async () => { await caches.open('another-app-cache') })
  site.publish('updated-release')
  await checkForUpdate(page)
  const apply = button(page, '업데이트 적용')
  await expect(apply).toBeDisabled()
  await startPreparedRace(page)
  await expect(heading(page, '경쟁 중')).toBeVisible()
  await expect(apply).toBeDisabled()
  await button(page, '잠시 중단').click()
  await expect(heading(page, '일시정지 중')).toBeVisible()
  await expect(apply).toBeDisabled()
  await button(page, '이어하기').click()
  await expect(heading(page, '경쟁 중')).toBeVisible()
  await button(page, '내 풀이 완료').click()
  await expect(heading(page, '채점하기')).toBeVisible()
  await expect(apply).toBeDisabled()
  await gradeRace(page)
  await page.goto(site.url + '#/')
  const backup = await getBackup(page)
  const previous = JSON.parse(backup.toString()).data

  const other = await context.newPage()
  await other.goto(site.url)
  await expect(ready(other)).toBeVisible()
  await expect(apply).toBeEnabled()
  await other.getByRole('button', { name: '분석 JSON 등록', exact: true }).click()
  await other.getByLabel('JSON 붙여넣기').fill(sample)
  await apply.click()
  await expect(page.getByText(/다른 탭이나 설치 창을 닫은 뒤/)).toBeVisible()
  await expect(other.getByLabel('JSON 붙여넣기')).toHaveValue(sample)
  expect(await controllerBuild(other)).toBe(site.original)
  expect(await controllerBuild(page)).toBe(site.original)
  await other.close()
  await button(page, '백업·복원').click()
  await page.getByLabel('백업 JSON 파일 선택').setInputFiles({
    name: 'upgrade-fixture.json', mimeType: 'application/json',
    buffer: backup,
  })
  await expect(heading(page, '복원 미리보기')).toBeVisible()
  await expect(apply).toBeDisabled()
  await button(page, '복원 취소').click()
  await button(page, '뒤로').click()

  await button(page, '장기 목표 경쟁').click()
  await button(page, '새 목표').click()
  await page.getByLabel('목표명').fill('다음 주 연습 계획')
  await expect(apply).toBeDisabled()
  await button(page, '취소').click()
  await button(page, '홈으로').click()

  await button(page, '분석 JSON 등록').click()
  await page.getByLabel('JSON 붙여넣기').fill(sample)
  await expect(apply).toBeDisabled()
  await button(page, '뒤로').click()
  await expect(apply).toBeDisabled()
  await button(page, '분석 JSON 등록').click()
  await page.getByLabel('JSON 붙여넣기').fill('')
  await button(page, '뒤로').click()
  await expect(apply).toBeEnabled()
  await Promise.all([page.waitForEvent('load'), apply.click()])
  await expect(ready(page)).toBeVisible()
  expect(await controllerBuild(page)).toBe('updated-release')
  await expect(page.locator('meta[name="test-release"]')).toHaveAttribute('content', 'updated-release')
  expect(JSON.parse((await getBackup(page)).toString()).data).toEqual(previous)
  const cacheNames = await page.evaluate(() => caches.keys())
  expect(cacheNames).toEqual(expect.arrayContaining([
    'another-app-cache', 'study-pace:pwa:/-050621/:' + site.original, 'study-pace:pwa:/-050621/:updated-release',
  ]))

  site.publish('broken-release', true)
  await checkForUpdate(page)
  await expect(page.getByText(/새 버전을 준비하지 못했습니다/)).toBeVisible()
  await expect(apply).toBeHidden()
  expect(await controllerBuild(page)).toBe('updated-release')
  expect(await page.evaluate(() => caches.keys())).not.toContain('study-pace:pwa:/-050621/:broken-release')
  await context.setOffline(true)
  await page.reload()
  await expect(ready(page)).toBeVisible()
  await button(page, '경쟁 기록').click()
  await button(page, sampleTitle).click()
  await expect(heading(page, '경쟁 결과')).toBeVisible()
})


test('Chromium reports the app as installable in a fresh non-incognito tablet profile', async ({ site }) => {
  const profile = await mkdtemp(resolve(tmpdir(), 'study-pace-install-'))
  try {
    const context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.STUDY_PACE_CHROMIUM, viewport: { width: 820, height: 1180 }, hasTouch: true,
    })
    try {
      const page = context.pages()[0] ?? await context.newPage()
      await page.goto(site.url)
      await expect(ready(page)).toBeVisible()
      const devtools = await context.newCDPSession(page)
      expect((await devtools.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([])
      await devtools.detach()
    } finally {
      await context.close()
    }
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
})
