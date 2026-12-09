import { startPreparedRace } from './raceHelpers'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

const appPath = '/study-pace/'
const templateTitle = '기출 드릴'
const updatedTitle = '기출 드릴 다음 계획'
const analyzedSample = await readFile(new URL('../../examples/algebra.json', import.meta.url), 'utf8')
const legacyBackup = await readFile(new URL('../fixtures/stage1-algebra-backup.json', import.meta.url))
const analyzedTitle: string = JSON.parse(analyzedSample).title
const difficulties = ['하', '중', '상']
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const numberInput = (page: Page, label: string) => page.getByLabel(label, { exact: true }).filter({ visible: true })
const templateCard = (page: Page, title: string) => page.getByRole('listitem').filter({ has: button(page, title) })

async function openNewTemplate(page: Page) {
  await button(page, '저장 세트 만들기').tap()
  await page.getByLabel('제목', { exact: true }).fill(templateTitle)
  await page.getByLabel('과목', { exact: true }).fill('수학')
  await numberInput(page, '분').fill('0')
  await numberInput(page, '초').fill('30')
}

async function setQuestionCounts(page: Page, counts: string[]) {
  for (const [index, difficulty] of difficulties.entries()) {
    await numberInput(page, `${difficulty} 문제 수`).fill(counts[index])
  }
}

async function backup(page: Page) {
  const download = page.waitForEvent('download')
  await button(page, '백업 내보내기').tap()
  const raw = await readFile(await (await download).path())
  return { raw, contents: JSON.parse(raw.toString()) }
}

async function restore(page: Page, raw: Buffer) {
  await button(page, '백업·복원').tap()
  await page.getByLabel('백업 JSON 파일 선택').setInputFiles({
    name: 'manual-template-backup.json', mimeType: 'application/json', buffer: raw,
  })
  await expect(page.getByText('복원 준비됨', { exact: true })).toBeVisible()
  await button(page, '복원 확인').tap()
  await button(page, '복원 실행').tap()
  await expect(heading(page, '복원 완료')).toBeVisible()
}

async function startRound(page: Page, memo: string) {
  await templateCard(page, templateTitle).getByRole('button', { name: '경쟁 준비', exact: true }).tap()
  await page.getByLabel('회차·범위 메모 (선택)', { exact: true }).fill(memo)
  if (await page.getByRole('radio').count() === 0) await button(page, '시뮬레이션 생성').tap()
  await page.getByRole('radio').first().check()
  await button(page, '이 상대와 경쟁 준비').tap()
  await startPreparedRace(page)
  await button(page, '내 풀이 완료').tap()
  await expect(heading(page, '채점하기')).toBeVisible()
}

async function setWrongCounts(page: Page, counts: string[]) {
  for (const [index, difficulty] of difficulties.entries()) {
    const input = numberInput(page, `${difficulty} 오답 수`)
    if (await input.isEnabled()) await input.fill(counts[index])
    else await expect(input).toHaveValue(counts[index])
  }
}

test('offline saved sets support separate rounds, count-based grades, editing, cloning, archiving and backup restore', async ({
  page, context, browser,
}) => {
  test.setTimeout(45_000)
  await page.goto(appPath)
  await expect(page.getByText('오프라인 사용 준비됨', { exact: true })).toBeVisible()
  await context.setOffline(true)
  await openNewTemplate(page)
  await setQuestionCounts(page, ['0', '4', '6'])
  await button(page, '저장 세트 저장').tap()
  await expect(heading(page, '문제 세트 상세')).toBeVisible()
  await expect(page.getByText(/00:30/)).toBeVisible()
  await page.reload()
  await expect(heading(page, '문제 세트 상세')).toBeVisible()
  await button(page, '학습').tap()
  await expect(templateCard(page, templateTitle)).toBeVisible()
  await expect(heading(page, '저장 세트')).toBeVisible()
  const sectionOrder = await page.getByRole('heading').allTextContents()
  expect(sectionOrder.indexOf('저장 세트')).toBeLessThan(sectionOrder.indexOf('분석 세트'))

  await startRound(page, '1회 · 1~10번')
  await expect(page.getByLabel('오답 문항 번호')).toHaveCount(0)
  await setWrongCounts(page, ['0', '1', '7'])
  await button(page, '채점 확정').tap()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(heading(page, '채점하기')).toBeVisible()
  await numberInput(page, '상 오답 수').fill('2')
  await button(page, '채점 초안 저장').tap()
  await expect(page.getByText('채점 초안이 저장되었습니다.')).toBeVisible()
  await page.reload()
  await expect(numberInput(page, '상 오답 수')).toHaveValue('2')
  await expect(numberInput(page, '중 오답 수')).toHaveValue('1')
  await button(page, '채점 확정').tap()
  await expect(heading(page, '경쟁 결과')).toBeVisible()
  await expect(page.getByText(/오답.*3|3.*오답/).first()).toBeVisible()
  await expect(page.getByText(/정답.*7|7.*정답/).first()).toBeVisible()
  await button(page, '메인 화면으로').tap()

  await startRound(page, '2회 · 다음 10번')
  await setWrongCounts(page, ['0', '0', '0'])
  await button(page, '채점 확정').tap()
  await expect(heading(page, '경쟁 결과')).toBeVisible()
  await button(page, '메인 화면으로').tap()
  await expect(templateCard(page, templateTitle)).toHaveCount(1)
  const before = (await backup(page)).contents.data
  expect(before.problemSets).toHaveLength(1)
  expect(before.problemSets[0]).toMatchObject({ title: templateTitle, sourceType: 'manual', counts: { 하: 0, 중: 4, 상: 6 } })
  expect(before.problemSets[0]).not.toHaveProperty('questions')
  expect(before.raceSessions).toHaveLength(2)
  expect(new Set(before.raceSessions.map((race: { id: string }) => race.id)).size).toBe(2)
  expect(before.raceSessions).toEqual(expect.arrayContaining([
    expect.objectContaining({ roundMemo: '1회 · 1~10번', manualWrong: { 하: 0, 중: 1, 상: 2 },
      result: expect.objectContaining({ user: expect.objectContaining({ wrong: 3 }) }) }),
    expect.objectContaining({ roundMemo: '2회 · 다음 10번', manualWrong: { 하: 0, 중: 0, 상: 0 } }),
  ]))
  for (const race of before.raceSessions) {
    expect(race.gradingMode).toBe('difficulty-counts')
    expect(race.plan.problemSet).toMatchObject({ id: before.problemSets[0].id, title: templateTitle, counts: { 하: 0, 중: 4, 상: 6 } })
    expect(race).not.toHaveProperty('wrong')
  }
  const raceIds = before.raceSessions.map((race: { id: string }) => race.id).sort()

  await button(page, templateTitle).tap()
  await button(page, '저장 세트 수정').tap()
  await page.getByLabel('제목', { exact: true }).fill(updatedTitle)
  await setQuestionCounts(page, ['1', '2', '3'])
  await numberInput(page, '초').fill('45')
  await button(page, '저장 세트 저장').tap()
  await expect(heading(page, '문제 세트 상세')).toBeVisible()
  await button(page, '경쟁자 시뮬레이션 확인').tap()
  await expect(numberInput(page, '초')).toHaveValue('45')
  await expect(page.getByText(/이전 입력 기준의 후보입니다/)).toBeVisible()
  await expect(button(page, '이 상대와 경쟁 준비')).toBeDisabled()
  await button(page, '뒤로').tap()
  await button(page, '저장 세트 복제').tap()
  await expect(heading(page, '문제 세트 상세')).toBeVisible()
  await button(page, '학습').tap()
  await button(page, updatedTitle).tap()
  await button(page, '저장 세트 보관').tap()
  await button(page, '보관 확인').tap()
  await expect(page.getByText('보관됨', { exact: true })).toBeVisible()
  await button(page, '학습').tap()

  const saved = await backup(page)
  const after = saved.contents.data
  expect(saved.contents.backupFormatVersion).toBe(11)
  expect(after.problemSets).toHaveLength(2)
  const archived = after.problemSets.find((item: { id: string }) => item.id === before.problemSets[0].id)
  expect(archived).toMatchObject({ title: updatedTitle, archived: true, defaultExpectedSeconds: 45, counts: { 하: 1, 중: 2, 상: 3 } })
  const duplicate = after.problemSets.find((item: { id: string }) => item.id !== archived.id)
  expect(duplicate).toMatchObject({ title: `${updatedTitle} (복제)`, sourceType: 'manual', archived: false, counts: { 하: 1, 중: 2, 상: 3 } })
  expect(after.raceSessions.map((race: { id: string }) => race.id).sort()).toEqual(raceIds)
  expect(after.raceSessions).toEqual(before.raceSessions)
  expect(after.opponentCandidates).toEqual(before.opponentCandidates)

  const fresh = await browser.newContext({ hasTouch: true, acceptDownloads: true })
  try {
    const restored = await fresh.newPage()
    await restored.goto(page.url().split('#')[0])
    await restore(restored, saved.raw)
    await button(restored, '학습').tap()
    const replay = (await backup(restored)).contents.data
    expect(replay.problemSets).toEqual(after.problemSets)
    expect(replay.raceSessions).toEqual(after.raceSessions)
    expect(replay.opponentCandidates).toEqual(after.opponentCandidates)

    await restore(restored, legacyBackup)
    await button(restored, '학습').tap()
    const backward = (await backup(restored)).contents.data
    expect(backward.problemSets).toEqual(expect.arrayContaining(after.problemSets))
    expect(backward.problemSets).toHaveLength(3)
    expect(backward.raceSessions).toEqual(after.raceSessions)
    await button(restored, analyzedTitle).tap()
    await button(restored, '경쟁자 시뮬레이션 확인').tap()
    await expect(restored.getByText(/반영한 경쟁: 정상 완료 기록 2회/)).toBeVisible()
    await button(restored, '시뮬레이션 생성').tap()
    await restored.getByRole('radio').first().check()
    await button(restored, '이 상대와 경쟁 준비').tap()
    await startPreparedRace(restored)
    await button(restored, '내 풀이 완료').tap()
    await restored.getByLabel('오답이 없으며 전부 정답임을 확인합니다').check()
    await button(restored, '채점 확정').tap()
    await button(restored, '메인 화면으로').tap()
    await button(restored, '저장 세트 만들기').tap()
    await restored.getByLabel('제목', { exact: true }).fill('다음 추천 세트')
    await restored.getByLabel('과목', { exact: true }).fill('수학')
    await setQuestionCounts(restored, ['4', '3', '3'])
    await expect(restored.getByText(/기록 기반 추천 00:30 · 최근 기록 3회 참고/)).toBeVisible()
    await expect(numberInput(restored, '분')).toHaveValue('0')
    await expect(numberInput(restored, '초')).toHaveValue('30')
  } finally {
    await fresh.close()
  }
})

test('rejects invalid manual totals and preserves the analyzed JSON entry', async ({ page }) => {
  await page.goto(appPath)
  await openNewTemplate(page)
  await expect(page.getByText(/추천에 필요한 기록이 부족해요/)).toBeVisible()
  for (const counts of [['0', '0', '0'], ['-1', '0', '3'], ['1.5', '0', '2'], ['501', '0', '0']]) {
    await setQuestionCounts(page, counts)
    await button(page, '저장 세트 저장').tap()
    await expect(page.getByRole('alert')).toBeVisible()
  }
  await button(page, '학습').tap()
  await expect(templateCard(page, templateTitle)).toHaveCount(0)
  await button(page, '분석 JSON 등록').tap()
  await page.getByLabel('JSON 붙여넣기').fill(analyzedSample)
  await button(page, '입력 검증').tap()
  await numberInput(page, '분').fill('0')
  await numberInput(page, '초').fill('30')
  await button(page, '문제 세트 저장').tap()
  await expect(heading(page, '문제 세트 상세')).toBeVisible()
  await expect(page.getByRole('row', { name: /3-1/ })).toBeVisible()
  await button(page, '학습').tap()
  await expect(templateCard(page, analyzedTitle)).toBeVisible()
  const exported = (await backup(page)).contents.data
  expect(exported.problemSets).toHaveLength(1)
  expect(exported.problemSets[0]).toMatchObject({ title: analyzedTitle, sourceType: 'analyzed' })
  expect(exported.problemSets[0].questions).toHaveLength(3)
})
