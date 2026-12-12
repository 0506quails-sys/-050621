import type { RaceSession } from '../domain/race'

export const BIRDS = ['직박구리', '박새', '오목눈이', '참새', '동고비', '곤줄박이', '딱새', '멧새', '물총새', '꾀꼬리'] as const

export const candidateNameKey = (id: string) => `candidate:${id}`
export const raceNameKey = (race: Pick<RaceSession, 'id' | 'candidateId'>) => race.candidateId ? candidateNameKey(race.candidateId) : `race:${race.id}`

export function birdName(key: string) {
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193)
  return BIRDS[(hash >>> 0) % BIRDS.length]
}
