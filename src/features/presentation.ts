import { effectiveElapsedMilliseconds, type RaceSession } from '../domain/race'

export function formatDuration(seconds: number) {
  const whole = Math.floor(seconds)
  const magnitude = Math.abs(whole)
  const minutes = String(Math.floor(magnitude / 60)).padStart(2, '0')
  const remainder = String(magnitude % 60).padStart(2, '0')
  return `${whole < 0 ? '−' : ''}${minutes}:${remainder}`
}

const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 2 })
const count = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 })

export function describeAccuracy(probability: number) {
  return `${percent.format(probability)} · 같은 난이도 10문제 중 평균 약 ${count.format(10 * probability)}문제`
}

export function describeTimeFactor(factor: number) {
  if (factor === 1) return '기준과 같음'
  return `기준보다 풀이 시간 ${percent.format(Math.abs(1 - factor))} ${factor < 1 ? '짧음' : '김'}`
}

export function nextRaceDisplayTick(race: RaceSession, wall: number) {
  if (race.status !== 'running' || race.startedAt === undefined || race.userElapsedSeconds !== undefined) return 1000
  const elapsed = effectiveElapsedMilliseconds(race, wall)
  const wholeSecond = 1000 - ((elapsed % 1000 + 1000) % 1000)
  const seconds = elapsed / 1000
  const question = race.plan.questions.find(item => item.completedAtSeconds > seconds)
  const boundary = question?.actions.find(action => action.endSeconds > seconds)?.endSeconds
  return boundary === undefined ? wholeSecond :
    Math.min(wholeSecond, Math.max(1, Math.ceil(boundary * 1000 - elapsed)))
}

export const outcomeLabels = { win: '승리', loss: '패배', tie: '무승부', cancelled: '중단' } as const
export const scoreNumber = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dateTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })
export const formatRecordDate = (at: number) => dateTime.format(at)
