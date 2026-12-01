export const CREATURES = 'creatures'
export const ECOSYSTEM_VERSION = 1

export const HABITATS = {
  forest: { name: '숲' },
  shore: { name: '해안' },
  sea: { name: '바다' },
} as const

export type Habitat = keyof typeof HABITATS
type Motion = 'perch' | 'scuttle' | 'float' | 'swim'

interface Species {
  name: string
  habitat: Habitat
  cost: number
  asset: string
  motion: Motion
  description: string
}

export const SPECIES = {
  tit: { name: '박새', habitat: 'forest', cost: 10, asset: 'art/tit.svg', motion: 'perch', description: '검은 머리와 흰 볼이 선명한 숲의 새예요.' },
  bulbul: { name: '직박구리', habitat: 'forest', cost: 20, asset: 'art/bulbul.svg', motion: 'perch', description: '나뭇가지에서 열매를 찾아요.' },
  longtail: { name: '오목눈이', habitat: 'forest', cost: 30, asset: 'art/longtail.svg', motion: 'perch', description: '둥근 몸에 긴 꼬리가 달린 작은 새예요.' },
  hermit: { name: '소라게', habitat: 'shore', cost: 10, asset: 'art/hermit.svg', motion: 'scuttle', description: '빈 조개껍데기를 등에 지고 다녀요.' },
  crab: { name: '게', habitat: 'shore', cost: 20, asset: 'art/crab.svg', motion: 'scuttle', description: '집게를 들고 모래 위를 걸어요.' },
  gull: { name: '갈매기', habitat: 'shore', cost: 30, asset: 'art/gull.svg', motion: 'perch', description: '해변 가까이에서 바람을 타고 날아요.' },
  clownfish: { name: '흰동가리', habitat: 'sea', cost: 10, asset: 'art/clownfish.svg', motion: 'swim', description: '주황색 몸과 흰 줄무늬가 산호 사이에서 눈에 띄어요.' },
  jellyfish: { name: '해파리', habitat: 'sea', cost: 20, asset: 'art/jellyfish.svg', motion: 'float', description: '부드럽게 몸을 움직이며 물속을 떠다녀요.' },
  turtle: { name: '바다거북', habitat: 'sea', cost: 30, asset: 'art/turtle.svg', motion: 'swim', description: '넓은 지느러미를 움직여 물속을 헤엄쳐요.' },
} as const satisfies Record<string, Species>

export type CreatureSpeciesId = keyof typeof SPECIES
export interface CreaturePosition { x: number; y: number }

export interface Creature {
  id: string
  purchaseId: string
  speciesId: CreatureSpeciesId
  position: CreaturePosition
  placed: boolean
  purchasedAt: number
  updatedAt: number
  revision: number
  version: typeof ECOSYSTEM_VERSION
}

export function isSpeciesId(value: unknown): value is CreatureSpeciesId {
  return typeof value === 'string' && Object.hasOwn(SPECIES, value)
}

export function isPurchaseId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{1,100}$/.test(value)
}

export const creatureId = (requestId: string) => `creature:${requestId}`

const placementSlots: Record<Habitat, CreaturePosition[]> = {
  forest: [{ x: .22, y: .56 }, { x: .65, y: .46 }, { x: .45, y: .38 }, { x: .77, y: .64 }, { x: .30, y: .70 }],
  shore: [{ x: .20, y: .77 }, { x: .48, y: .70 }, { x: .78, y: .62 }, { x: .31, y: .60 }, { x: .66, y: .81 }],
  sea: [{ x: .23, y: .47 }, { x: .54, y: .36 }, { x: .75, y: .64 }, { x: .37, y: .70 }, { x: .66, y: .49 }],
}

export function initialPlacement(speciesId: CreatureSpeciesId, owned: Creature[]): CreaturePosition {
  const habitat = SPECIES[speciesId].habitat
  const placed = owned.filter(item => item.placed && SPECIES[item.speciesId].habitat === habitat)
  const slots = placementSlots[habitat]
  const firstFree = slots.find(slot => !placed.some(({ position }) =>
    Math.abs(position.x - slot.x) < .12 && Math.abs(position.y - slot.y) < .12))
  return { ...(firstFree ?? slots[placed.length % slots.length]) }
}
