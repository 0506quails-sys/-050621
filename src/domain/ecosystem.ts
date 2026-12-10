import creatureArt from './creatureArt.json'

export const CREATURES = 'creatures'
export const ECOSYSTEM_VERSION = 1
export const CATALOG_VERSION = 3

export const HABITATS = {
  forest: { name: '숲' },
  shore: { name: '해안' },
  sea: { name: '바다' },
} as const

export const RARITIES = {
  common: { name: '일반', cost: 10 },
  special: { name: '특별', cost: 20 },
  rare: { name: '희귀', cost: 40 },
  heroic: { name: '영웅', cost: 70 },
  legendary: { name: '전설', cost: 110 },
} as const

export type Habitat = keyof typeof HABITATS
export type Rarity = keyof typeof RARITIES
type Motion = 'perch' | 'scuttle' | 'float' | 'swim' | 'walk' | 'flutter' | 'wade' | 'bottom'
type Zone = 'canopy' | 'woodland' | 'sand' | 'tidal' | 'surface' | 'water' | 'seafloor'

function species(id: keyof typeof creatureArt, name: string, habitat: Habitat, rarity: Rarity, motion: Motion,
  zone: Zone, description: string, scale = 1, pace = 1, range = 1) {
  return { name, habitat, rarity, cost: RARITIES[rarity].cost, motion, zone, description, scale, pace, range,
    version: CATALOG_VERSION, asset: `art/creatures/${id}.webp`, detailAsset: `art/creatures/detail/${id}.webp`,
    artLayout: creatureArt[id] }
}

export const SPECIES = {
  // forest
  tit: species('tit', '박새', 'forest', 'common', 'perch', 'canopy', '검은 머리와 흰 볼이 또렷한 작은 새예요.', .88, 1.08, .8),
  bulbul: species('bulbul', '직박구리', 'forest', 'common', 'perch', 'canopy', '뾰족한 머리깃과 붉은 갈색 볼이 눈에 띄어요.', 1.04, .94, 1),
  longtail: species('longtail', '오목눈이', 'forest', 'special', 'perch', 'canopy', '둥근 몸과 길게 뻗은 꼬리가 특징이에요.', .9, 1.14, .9),
  sparrow: species('sparrow', '참새', 'forest', 'common', 'perch', 'canopy', '밤색 머리와 볼의 검은 점을 찾아보세요.', .84, 1.08, .72),
  nuthatch: species('nuthatch', '동고비', 'forest', 'special', 'perch', 'canopy', '회청색 등과 눈을 지나는 검은 줄이 있어요.', .89, 1.06, .7),
  'varied-tit': species('varied-tit', '곤줄박이', 'forest', 'special', 'perch', 'canopy', '담황색 볼과 주황빛 배가 어울려요.', .9, .97, .9),
  redstart: species('redstart', '딱새', 'forest', 'rare', 'perch', 'canopy', '주황색 꼬리와 날개의 흰 반점이 또렷해요.', .88, 1.12, .9),
  oriole: species('oriole', '꾀꼬리', 'forest', 'rare', 'perch', 'canopy', '노란 몸과 검은 날개가 선명하게 대비돼요.', 1, .93, 1.15),
  woodpecker: species('woodpecker', '청딱따구리', 'forest', 'rare', 'perch', 'canopy', '연두빛 등과 뾰족한 부리를 살펴보세요.', 1.05, .87, .8),
  'scops-owl': species('scops-owl', '소쩍새', 'forest', 'heroic', 'perch', 'canopy', '작은 귀깃과 나무껍질처럼 고운 무늬가 있어요.', 1.08, .79, .7),
  chipmunk: species('chipmunk', '다람쥐', 'forest', 'common', 'walk', 'woodland', '등에 이어지는 줄무늬와 작은 앞발이 특징이에요.', .92, 1.17, .9),
  squirrel: species('squirrel', '청설모', 'forest', 'special', 'walk', 'woodland', '풍성한 꼬리와 쫑긋한 귀가 눈에 띄어요.', 1.06, 1.1, 1.2),
  'water-deer': species('water-deer', '고라니', 'forest', 'rare', 'walk', 'woodland', '큰 귀와 둥근 이마, 가는 다리를 살펴보세요.', 1.22, .8, .9),
  'sika-deer': species('sika-deer', '꽃사슴', 'forest', 'heroic', 'walk', 'woodland', '갈색 몸 위로 흰 점이 줄지어 있어요.', 1.28, .84, 1),
  'red-fox': species('red-fox', '붉은여우', 'forest', 'heroic', 'walk', 'woodland', '검은 발과 흰 끝이 달린 굵은 꼬리가 보여요.', 1.13, .96, 1.05),
  badger: species('badger', '오소리', 'forest', 'heroic', 'walk', 'woodland', '하얀 얼굴과 검은 눈가 줄무늬가 특징이에요.', 1.08, .76, .88),
  'raccoon-dog': species('raccoon-dog', '너구리', 'forest', 'legendary', 'walk', 'woodland', '복슬복슬한 회갈색 털과 짙은 눈가가 보여요.', 1.14, .87, .95),
  'moon-bear': species('moon-bear', '반달가슴곰', 'forest', 'legendary', 'walk', 'woodland', '검은 가슴의 밝은 초승달 모양을 살펴보세요.', 1.32, .7, .9),
  'red-panda': species('red-panda', '레서판다', 'forest', 'legendary', 'walk', 'woodland', '적갈색 털과 고리무늬 꼬리가 눈에 띄어요.', 1.14, .91, .9),
  swallowtail: species('swallowtail', '호랑나비', 'forest', 'legendary', 'flutter', 'canopy', '노란 날개의 검은 줄과 꼬리처럼 뻗은 끝이 보여요.', .86, 1.25, 1.15),
  // shore
  gull: species('gull', '괭이갈매기', 'shore', 'common', 'perch', 'sand', '꼬리 끝에 검은 띠가 있는 갈매기예요.', 1, .91, 1),
  'herring-gull': species('herring-gull', '재갈매기', 'shore', 'special', 'perch', 'sand', '밝은 회색 등과 두툼한 부리가 눈에 띄어요.', 1.08, .88, 1.1),
  'little-tern': species('little-tern', '쇠제비갈매기', 'shore', 'rare', 'flutter', 'sand', '뾰족한 날개와 깊이 갈라진 꼬리가 있어요.', .88, 1.12, 1.15),
  oystercatcher: species('oystercatcher', '검은머리물떼새', 'shore', 'special', 'wade', 'sand', '흑백 깃과 길고 붉은 부리가 또렷해요.', .98, .96, .85),
  'kentish-plover': species('kentish-plover', '흰물떼새', 'shore', 'common', 'wade', 'sand', '밝은 목깃과 모래빛 등, 짧은 부리가 보여요.', .83, 1.1, .86),
  sandpiper: species('sandpiper', '민물도요', 'shore', 'common', 'wade', 'sand', '가느다란 부리와 촘촘한 등 무늬를 살펴보세요.', .9, 1.14, 1),
  curlew: species('curlew', '마도요', 'shore', 'rare', 'wade', 'tidal', '길게 휘어진 부리와 길쭉한 다리가 특징이에요.', 1.12, .87, .78),
  spoonbill: species('spoonbill', '저어새', 'shore', 'heroic', 'wade', 'tidal', '숟가락처럼 넓적해진 부리 끝을 찾아보세요.', 1.18, .81, .75),
  egret: species('egret', '노랑부리백로', 'shore', 'heroic', 'wade', 'tidal', '흰 깃과 노란 부리, 가는 다리가 보여요.', 1.15, .75, .72),
  heron: species('heron', '왜가리', 'shore', 'rare', 'wade', 'tidal', '길게 접힌 목과 회색 날개가 특징이에요.', 1.21, .72, .8),
  'night-heron': species('night-heron', '검은댕기해오라기', 'shore', 'rare', 'wade', 'tidal', '뒷머리의 짙은 깃과 황갈색 줄무늬가 보여요.', 1.05, .9, .72),
  'crested-murrelet': species('crested-murrelet', '뿔쇠오리', 'shore', 'heroic', 'swim', 'surface', '작은 머리에 길게 솟은 깃이 눈에 띄어요.', .95, .94, .83),
  auk: species('auk', '바다오리', 'shore', 'heroic', 'swim', 'surface', '검은 등과 하얀 배가 선명하게 나뉘어요.', 1.05, .88, .76),
  'little-penguin': species('little-penguin', '쇠푸른펭귄', 'shore', 'legendary', 'wade', 'sand', '푸른빛 등과 짧은 지느러미 모양 날개가 보여요.', 1.04, .85, .8),
  'spotted-seal': species('spotted-seal', '점박이물범', 'shore', 'legendary', 'swim', 'surface', '길쭉한 몸과 곳곳의 짙은 반점이 특징이에요.', 1.27, .78, .87),
  crab: species('crab', '달랑게', 'shore', 'common', 'scuttle', 'sand', '높은 눈자루와 펼쳐진 다리를 살펴보세요.', .94, 1.08, .82),
  'fiddler-crab': species('fiddler-crab', '농게', 'shore', 'special', 'scuttle', 'sand', '한쪽 집게가 유난히 크게 그려진 게예요.', .96, 1.03, .83),
  'sand-bubbler': species('sand-bubbler', '엽낭게', 'shore', 'special', 'scuttle', 'sand', '작은 몸과 가늘게 접히는 다리가 특징이에요.', .84, 1.2, .7),
  'bell-crab': species('bell-crab', '딸랑게', 'shore', 'legendary', 'scuttle', 'sand', '둥글게 넓은 등딱지와 안쪽으로 접힌 집게가 있어요.', 1.02, .86, .75),
  hermit: species('hermit', '딸기소라게', 'shore', 'legendary', 'scuttle', 'sand', '붉은 다리와 나선형 껍데기가 눈에 띄어요.', 1.02, .79, .82),
  // sea
  clownfish: species('clownfish', '흰동가리', 'sea', 'common', 'swim', 'water', '주황색 몸을 가로지르는 굵은 흰 띠가 보여요.', .99, 1.14, 1.1),
  surgeonfish: species('surgeonfish', '양쥐돔', 'sea', 'special', 'swim', 'water', '납작한 몸과 꼬리 쪽의 밝은 표시를 살펴보세요.', .94, 1.08, .95),
  'yellow-tang': species('yellow-tang', '노랑양쥐돔', 'sea', 'common', 'swim', 'water', '높이 솟은 노란 지느러미와 뾰족한 주둥이가 보여요.', .92, 1.13, 1),
  bannerfish: species('bannerfish', '배너피시', 'sea', 'special', 'swim', 'water', '깃발처럼 길게 늘어진 등지느러미가 특징이에요.', .96, .97, .83),
  lionfish: species('lionfish', '쏠배감펭', 'sea', 'rare', 'swim', 'water', '부채처럼 펼친 지느러미와 붉은 줄무늬가 보여요.', 1.06, .83, .76),
  mandarinfish: species('mandarinfish', '만다린피시', 'sea', 'rare', 'swim', 'water', '파란색과 주황색 물결무늬를 살펴보세요.', .92, 1.08, .8),
  seahorse: species('seahorse', '해마', 'sea', 'rare', 'float', 'water', '말을 닮은 머리와 안으로 말린 꼬리가 있어요.', .88, .93, .57),
  jellyfish: species('jellyfish', '보름달물해파리', 'sea', 'common', 'float', 'water', '반투명한 둥근 몸 안쪽에 네 고리가 보여요.', .96, .92, .75),
  'nomura-jelly': species('nomura-jelly', '노무라입깃해파리', 'sea', 'special', 'float', 'water', '넓고 도톰한 우산 모양과 풍성한 입팔이 보여요.', 1.1, .75, .73),
  turtle: species('turtle', '푸른바다거북', 'sea', 'special', 'swim', 'water', '둥근 등딱지와 넓은 앞지느러미가 특징이에요.', 1.12, .8, .92),
  hawksbill: species('hawksbill', '매부리바다거북', 'sea', 'heroic', 'swim', 'water', '뾰족하게 굽은 부리와 겹겹의 등 무늬가 있어요.', 1.15, .85, .98),
  dolphin: species('dolphin', '큰돌고래', 'sea', 'heroic', 'swim', 'water', '둥근 이마에서 짧은 주둥이가 이어져요.', 1.2, 1.03, 1.12),
  beluga: species('beluga', '흰고래', 'sea', 'heroic', 'swim', 'water', '하얀 몸, 둥근 이마와 매끈한 등선이 보여요.', 1.21, .83, .88),
  humpback: species('humpback', '혹등고래', 'sea', 'legendary', 'swim', 'water', '긴 가슴지느러미와 목 아래 주름이 특징이에요.', 1.42, .69, .86),
  'whale-shark': species('whale-shark', '고래상어', 'sea', 'legendary', 'swim', 'water', '넓고 납작한 머리 뒤로 흰 점이 줄지어 있어요.', 1.38, .74, .87),
  manta: species('manta', '만타가오리', 'sea', 'legendary', 'swim', 'water', '날개 같은 넓은 지느러미와 입가의 돌기가 보여요.', 1.24, .81, 1),
  'eagle-ray': species('eagle-ray', '점박이매가오리', 'sea', 'legendary', 'swim', 'water', '짙은 몸의 흰 점과 길게 뻗은 꼬리가 특징이에요.', 1.2, .96, 1.13),
  cuttlefish: species('cuttlefish', '갑오징어', 'sea', 'rare', 'swim', 'water', '몸 가장자리의 잔물결 같은 지느러미가 보여요.', .97, .91, .84),
  octopus: species('octopus', '참문어', 'sea', 'heroic', 'bottom', 'seafloor', '부드럽게 굽은 여러 팔과 빨판을 살펴보세요.', 1.05, .8, .83),
  'blue-starfish': species('blue-starfish', '푸른불가사리', 'sea', 'common', 'bottom', 'seafloor', '선명한 푸른빛 몸에서 다섯 팔이 뻗어 있어요.', .9, .72, .57),
} as const

// Stable IDs for broad names used by the first catalog. Existing ownership follows the IDs.
export const LEGACY_SPECIES = {
  tit: { name: '박새', cost: 10 }, bulbul: { name: '직박구리', cost: 20 }, longtail: { name: '오목눈이', cost: 30 },
  hermit: { name: '소라게', cost: 10 }, crab: { name: '게', cost: 20 }, gull: { name: '갈매기', cost: 30 },
  clownfish: { name: '흰동가리', cost: 10 }, jellyfish: { name: '해파리', cost: 20 }, turtle: { name: '바다거북', cost: 30 },
} as const

export type CreatureSpeciesId = keyof typeof SPECIES

// Catalog v2 prices are tied to the species ID so later changes cannot rewrite old purchases.
const legacyCatalogPrices: Partial<Record<CreatureSpeciesId, number>> = {
  tit: 20, bulbul: 20, longtail: 40, sparrow: 20, nuthatch: 40,
  'varied-tit': 40, redstart: 80, oriole: 80, woodpecker: 80, 'scops-owl': 140,
  chipmunk: 20, squirrel: 40, 'water-deer': 80, 'sika-deer': 140, 'red-fox': 140,
  badger: 140, 'raccoon-dog': 220, 'moon-bear': 220, 'red-panda': 220, swallowtail: 220,
  gull: 20, 'herring-gull': 40, 'little-tern': 80, oystercatcher: 40, 'kentish-plover': 20,
  sandpiper: 20, curlew: 80, spoonbill: 140, egret: 140, heron: 80,
  'night-heron': 80, 'crested-murrelet': 140, auk: 140, 'little-penguin': 220, 'spotted-seal': 220,
  crab: 20, 'fiddler-crab': 40, 'sand-bubbler': 40, 'bell-crab': 220, hermit: 220,
  clownfish: 20, surgeonfish: 40, 'yellow-tang': 20, bannerfish: 40, lionfish: 80,
  mandarinfish: 80, seahorse: 80, jellyfish: 20, 'nomura-jelly': 40, turtle: 40,
  hawksbill: 140, dolphin: 140, beluga: 140, humpback: 220, 'whale-shark': 220,
  manta: 220, 'eagle-ray': 220, cuttlefish: 80, octopus: 140, 'blue-starfish': 20,
}

export type CreatureCatalogVersion = 2 | typeof CATALOG_VERSION

export function purchasePrice(id: CreatureSpeciesId, catalogVersion: unknown) {
  if (catalogVersion === CATALOG_VERSION) return SPECIES[id].cost
  if (catalogVersion === 2) return legacyCatalogPrices[id]
  if (catalogVersion === undefined && Object.hasOwn(LEGACY_SPECIES, id)) {
    return LEGACY_SPECIES[id as keyof typeof LEGACY_SPECIES].cost
  }
}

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
