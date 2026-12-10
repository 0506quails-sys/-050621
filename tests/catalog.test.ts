import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { describe, expect, test } from 'vitest'
import { CATALOG_VERSION, HABITATS, LEGACY_SPECIES, purchasePrice, RARITIES, SPECIES, type CreatureSpeciesId } from '../src/domain/ecosystem'

const previousPrices = { common: 20, special: 40, rare: 80, heroic: 140, legendary: 220 } as const

function imageDimensions(image: Buffer, asset: string) {
  expect(image.toString('ascii', 0, 4), asset).toBe('RIFF')
  expect(image.toString('ascii', 8, 12), asset).toBe('WEBP')
  const chunk = image.toString('ascii', 12, 16)
  if (chunk === 'VP8L') {
    const packed = image.readUInt32LE(21)
    expect((packed >>> 28) & 1, asset).toBe(1)
    return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 }
  }
  expect(chunk, asset).toBe('VP8X')
  expect(image[20] & 0x10, asset).toBe(0x10)
  return { width: image.readUIntLE(24, 3) + 1, height: image.readUIntLE(27, 3) + 1 }
}

describe('the illustrated species catalog', () => {
  test('has 60 individually named species and 12 of each correctly priced rarity', () => {
    const list = Object.entries(SPECIES)
    expect(list).toHaveLength(60)
    expect(new Set(list.map(([, info]) => info.name)).size).toBe(60)
    expect(Object.values(RARITIES).map(info => info.cost)).toEqual([10, 20, 40, 70, 110])
    for (const habitat of Object.keys(HABITATS)) expect(list.filter(([, info]) => info.habitat === habitat)).toHaveLength(20)
    for (const rarity of Object.keys(RARITIES)) expect(list.filter(([, info]) => info.rarity === rarity)).toHaveLength(12)
    for (const [id, info] of list) {
      expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/)
      expect(info.cost).toBe(RARITIES[info.rarity].cost)
      expect(info.asset).toBe(`art/creatures/${id}.webp`)
      expect(info.detailAsset).toBe(`art/creatures/detail/${id}.webp`)
      expect(info.version).toBe(CATALOG_VERSION)
    }
  })

  test('has distinct transparent artwork with a larger same-ratio detail asset for each creature', async () => {
    const digests = await Promise.all(Object.values(SPECIES).map(async ({ asset, detailAsset, artLayout }) => {
      const [display, detail] = await Promise.all([asset, detailAsset].map(path =>
        readFile(new URL(`../public/${path}`, import.meta.url))))
      const small = imageDimensions(display, asset)
      const large = imageDimensions(detail, detailAsset)
      expect(large, detailAsset).toMatchObject({ width: artLayout.width, height: artLayout.height })
      for (const origin of [artLayout.originX, artLayout.originY]) {
        expect(origin, asset).toBeGreaterThan(0)
        expect(origin, asset).toBeLessThan(1)
      }
      expect(Math.max(small.width, small.height), asset).toBeGreaterThanOrEqual(120)
      expect(Math.max(large.width, large.height), detailAsset).toBeGreaterThan(Math.max(small.width, small.height))
      expect(small.width / small.height, asset).toBeCloseTo(large.width / large.height, 1)
      return [display, detail].map(image => createHash('sha256').update(image).digest('hex'))
    }))
    expect(new Set(digests.flat()).size).toBe(120)
  })

  test('recognizes original creature prices and preserves every previous catalog price', () => {
    for (const [key, info] of Object.entries(LEGACY_SPECIES)) {
      const id = key as CreatureSpeciesId
      expect(purchasePrice(id, undefined)).toBe(info.cost)
    }
    for (const key of Object.keys(SPECIES) as CreatureSpeciesId[]) {
      const info = SPECIES[key]
      expect(purchasePrice(key, 2)).toBe(previousPrices[info.rarity])
      expect(purchasePrice(key, CATALOG_VERSION)).toBe(info.cost)
      expect(purchasePrice(key, 9)).toBeUndefined()
    }
    expect(purchasePrice('water-deer', undefined)).toBeUndefined()
    expect(SPECIES.gull.name).toBe('괭이갈매기')
    expect(SPECIES.crab.name).toBe('달랑게')
    expect(SPECIES.hermit.name).toBe('딸기소라게')
    expect(SPECIES.jellyfish.name).toBe('보름달물해파리')
    expect(SPECIES.turtle.name).toBe('푸른바다거북')
  })
})
