import { useEffect, useMemo, useState } from 'react'
import type { OpponentCandidate } from '../domain/candidates'
import type { RaceSession } from '../domain/race'

export const BIRDS = ['직박구리', '박새', '오목눈이', '참새', '동고비', '곤줄박이', '딱새', '멧새', '물총새', '꾀꼬리']
const STORAGE_KEY = 'study-pace:opponent-display-names'

export const candidateNameKey = (id: string) => `candidate:${id}`
export const raceNameKey = (race: RaceSession) => race.candidateId ? candidateNameKey(race.candidateId) : `race:${race.id}`

export function birdName(key: string) {
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193)
  return BIRDS[(hash >>> 0) % BIRDS.length]
}

export function assignOpponentNames(existing: ReadonlyMap<string, string>, opponents: { key: string; created: number }[]) {
  if (opponents.every(({ key }) => existing.has(key))) return existing
  const names = new Map(existing)
  const used = new Set(existing.values())
  const ordered = [...opponents].sort((a, b) => a.created - b.created || a.key.localeCompare(b.key))
  for (const { key } of ordered) {
    if (names.has(key)) continue
    const base = birdName(key)
    let name = base
    for (let suffix = 2; used.has(name); suffix++) name = `${base} ${suffix}`
    names.set(key, name)
    used.add(name)
  }
  return names
}

function loadNames() {
  const names = new Map<string, string>()
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(stored)) return names
    const used = new Set()
    for (const item of stored) {
      if (!Array.isArray(item) || typeof item[0] !== 'string' || typeof item[1] !== 'string') continue
      const base = birdName(item[0])
      const suffix = item[1].slice(base.length)
      if (!names.has(item[0]) && !used.has(item[1]) && item[1].startsWith(base) &&
          (suffix === '' || /^ ([2-9]|[1-9][0-9]+)$/.test(suffix))) {
        names.set(item[0], item[1])
        used.add(item[1])
      }
    }
  } catch {
    // If browser storage is unavailable, names still work for the current tab.
  }
  return names
}

export function useOpponentNames(candidates: OpponentCandidate[] | undefined, races: RaceSession[] | undefined) {
  const [saved, setSaved] = useState<ReadonlyMap<string, string>>(loadNames)
  const names = useMemo(() => assignOpponentNames(saved, [
    ...(candidates ?? []).map(item => ({ key: candidateNameKey(item.id), created: item.createdAt })),
    ...(races ?? []).map(item => ({ key: raceNameKey(item), created: item.preparedAt })),
  ]), [saved, candidates, races])

  useEffect(() => {
    if (names === saved) return
    setSaved(names)
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...names])) } catch { /* Keep in-memory labels. */ }
  }, [names, saved])

  return (key: string) => names.get(key) ?? birdName(key)
}
