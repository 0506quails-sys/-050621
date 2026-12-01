import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { describe, expect, test } from 'vitest'
import { CATALOG_VERSION, HABITATS, LEGACY_SPECIES, purchasePrice, RARITIES, SPECIES, type CreatureSpeciesId } from '../src/domain/ecosystem'

describe('the illustrated species catalog', () => {
  test('has 60 individually named species and 12 of each correctly priced rarity', () => {
    const list = Object.entries(SPECIES)
    expect(list).toHaveLength(60)
    expect(new Set(list.map(([, info]) => info.name)).size).toBe(60)
    expect(Object.values(RARITIES).map(info => info.cost)).toEqual([20, 40, 80, 140, 220])
    for (const habitat of Object.keys(HABITATS)) expect(list.filter(([, info]) => info.habitat === habitat)).toHaveLength(20)
    for (const rarity of Object.keys(RARITIES)) expect(list.filter(([, info]) => info.rarity === rarity)).toHaveLength(12)
    for (const [id, info] of list) {
      expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/)
      expect(info.cost).toBe(RARITIES[info.rarity].cost)
      expect(info.asset).toBe(`art/${info.habitat}/${id}.svg`)
      expect(info.version).toBe(CATALOG_VERSION)
    }
  })

  test('has distinct, safe and non-empty artwork for every catalog entry', async () => {
    const digests = await Promise.all(Object.values(SPECIES).map(async ({ asset }) => {
      const svg = await readFile(new URL(`../public/${asset}`, import.meta.url), 'utf8')
      expect(svg, asset).toMatch(/<svg[^>]*viewBox="0 0 144 112"/)
      expect(svg, asset).toMatch(/<path\b/)
      expect(svg, asset).not.toMatch(/<(?:script|foreignObject|text)\b|\bhref=['"]https?:/)
      return createHash('sha256').update(svg).digest('hex')
    }))
    expect(new Set(digests).size).toBe(digests.length)
  })

  test('recognizes all nine legacy IDs and their immutable prices', () => {
    for (const [key, info] of Object.entries(LEGACY_SPECIES)) {
      const id = key as CreatureSpeciesId
      expect(purchasePrice(id, undefined)).toBe(info.cost)
      expect(purchasePrice(id, 2)).toBe(SPECIES[id].cost)
      expect(purchasePrice(id, 9)).toBeUndefined()
    }
    expect(purchasePrice('water-deer', undefined)).toBeUndefined()
    expect(SPECIES.gull.name).toBe('괭이갈매기')
    expect(SPECIES.crab.name).toBe('달랑게')
    expect(SPECIES.hermit.name).toBe('딸기소라게')
    expect(SPECIES.jellyfish.name).toBe('보름달물해파리')
    expect(SPECIES.turtle.name).toBe('푸른바다거북')
  })
})
