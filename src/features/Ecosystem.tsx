import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { HABITATS, SPECIES, type Creature, type CreaturePosition, type CreatureSpeciesId, type Habitat } from '../domain/ecosystem'
import { CreatureImage, EcosystemCatalog, SpeciesDetail, SpeciesGrade, habitatOrder, speciesOrder } from './EcosystemCatalog'
import { storageMessage } from '../storage/repository'
import './ecosystem.css'

interface EcosystemProps {
  data?: Creature[]
  balance?: number
  writing: boolean
  error: string
  onBuy: (speciesId: CreatureSpeciesId, requestId: string) => Promise<void>
  onPlace: (creature: Creature, position: CreaturePosition | null) => Promise<void>
  onHome: () => void
  onRewards: () => void
  onRestChange: (rest: boolean) => void
  onDirty: (dirty: boolean) => void
}

const landscapeAsset = `${import.meta.env.BASE_URL}art/ecosystem.webp`
const sceneLimit = 8
const clamp = (value: number) => Math.max(0, Math.min(1, value))
const directionButtons = [
  { name: '위로', label: '↑', x: 0, y: -.1 },
  { name: '왼쪽으로', label: '←', x: -.1, y: 0 },
  { name: '아래로', label: '↓', x: 0, y: .1 },
  { name: '오른쪽으로', label: '→', x: .1, y: 0 },
]

interface Placement { creature: Creature; position: CreaturePosition }

type Species = typeof SPECIES[CreatureSpeciesId]
type Zone = { left: number; top: number; width: number; height: number; slope?: number }

function placementZone(species: Species): Zone {
  if (species.habitat === 'forest') {
    return species.zone === 'canopy' ? { left: .14, top: .18, width: .72, height: .37 } :
      { left: .15, top: .75, width: .67, height: .14 }
  }
  if (species.habitat === 'shore') {
    if (species.zone === 'surface') return { left: .66, top: .47, width: .17, height: .14 }
    if (species.motion === 'flutter') return { left: .28, top: .10, width: .54, height: .20 }
    return species.zone === 'tidal' ? { left: .31, top: .57, width: .14, height: .32, slope: .35 } :
      { left: .11, top: .57, width: .17, height: .32, slope: .35 }
  }
  if (species.zone === 'surface') return { left: .15, top: .20, width: .67, height: .21 }
  if (species.zone === 'seafloor') return { left: .15, top: .74, width: .67, height: .13 }
  return { left: .15, top: .40, width: .67, height: .33 }
}

function positionStyle(position: CreaturePosition, species: Species): CSSProperties {
  const zone = placementZone(species)
  return { left: `${100 * (zone.left + zone.width * position.x + (zone.slope ?? 0) * position.y)}%`,
    top: `${100 * (zone.top + zone.height * position.y)}%` }
}

function readPointer(event: MouseEvent<HTMLButtonElement>, species: Species): CreaturePosition {
  const rect = event.currentTarget.getBoundingClientRect()
  if (event.detail === 0 && !(event.clientX || event.clientY)) return { x: .5, y: .5 }
  const zone = placementZone(species)
  const y = clamp(((event.clientY - rect.top) / rect.height - zone.top) / zone.height)
  const x = ((event.clientX - rect.left) / rect.width - zone.left - (zone.slope ?? 0) * y) / zone.width
  return { x: clamp(x), y }
}

function spriteStyle(position: CreaturePosition, species: Species) {
  const { width, height, originX, originY } = species.artLayout
  const size = Math.min(88, Math.max(32, 62 * species.scale * (.86 + .18 * position.y)))
  const ratio = size / Math.max(width, height)
  return { ...positionStyle(position, species), '--eco-art-width': `${width * ratio}px`, '--eco-art-height': `${height * ratio}px`,
    '--eco-origin-x': `${originX * 100}%`, '--eco-origin-y': `${originY * 100}%`,
    '--eco-offset-x': `${originX * -100}%`, '--eco-offset-y': `${originY * -100}%`,
    '--eco-depth': 2 + Math.round(position.y * 3),
  }
}

function motionStyle(creature: Creature, species: Species, index: number): CSSProperties {
  const variation = creature.id.charCodeAt(creature.id.length - 1) % 13
  const shore = species.zone === 'sand' || species.zone === 'tidal'
  return { ...spriteStyle(creature.position, species), '--eco-delay': `${-.47 * (variation + index)}s`,
    '--eco-speed': `${(12 + variation * .24) * species.pace}s`,
    '--eco-distance': `${(shore ? 8 : 16) * Math.min(1.35, species.range)}px`,
  } as CSSProperties
}

function sceneCreatures(data: Creature[], habitat: Habitat, focused?: string) {
  return data.filter(creature => creature.placed && SPECIES[creature.speciesId].habitat === habitat)
    .sort((a, b) => Number(b.id === focused) - Number(a.id === focused) || b.purchasedAt - a.purchasedAt || a.id.localeCompare(b.id))
    .slice(0, sceneLimit)
}

function Landscape({ data, resting, placement, inspected, onInspect, onMove, habitat }: {
  data: Creature[]
  resting: boolean
  placement?: Placement
  inspected?: string
  onInspect: (id: string) => void
  onMove: (position: CreaturePosition) => void
  habitat: { id: Habitat; visit: number }
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const habitats = useRef<Partial<Record<Habitat, HTMLDivElement | null>>>({})
  const [visible, setVisible] = useState(false)
  const [areasInView, setAreasInView] = useState<Partial<Record<Habitat, boolean>>>({})
  const [foreground, setForeground] = useState(() => !document.hidden)
  const placing = placement && SPECIES[placement.creature.speciesId].habitat

  useEffect(() => {
    const update = () => setForeground(!document.hidden)
    document.addEventListener('visibilitychange', update)
    const observer = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
      : undefined
    if (viewport.current && observer) observer.observe(viewport.current)
    if (!observer) setVisible(true)
    const areaObserver = observer && new IntersectionObserver(entries => {
      setAreasInView(previous => {
        const next = { ...previous }
        for (const entry of entries) {
          const id = habitatOrder.find(key => habitats.current[key] === entry.target)
          if (id) next[id] = entry.isIntersecting
        }
        return next
      })
    }, { root: viewport.current })
    for (const id of habitatOrder) {
      const area = habitats.current[id]
      if (area && areaObserver) areaObserver.observe(area)
    }
    return () => {
      document.removeEventListener('visibilitychange', update)
      observer?.disconnect()
      areaObserver?.disconnect()
    }
  }, [])

  useEffect(() => {
    if (!habitat.visit) return
    const view = viewport.current
    const area = habitats.current[habitat.id]
    if (view && area) view.scrollLeft = area.offsetLeft + (area.offsetWidth - view.clientWidth) / 2
  }, [habitat])

  return <div className="eco-viewport" role="region" aria-label="생태계 풍경" ref={viewport} tabIndex={0}>
    <div className="eco-world" data-animate={visible && foreground && !placement}>
      <img src={landscapeAsset} className="eco-landscape" alt="" draggable={false} />
      {habitatOrder.map(id => <div key={id} className={`eco-habitat eco-habitat-${id}${placing === id ? ' eco-placing' : ''}`}
        data-visible={areasInView[id] ?? typeof IntersectionObserver !== 'function'}
        ref={node => { habitats.current[id] = node }}>
        {sceneCreatures(data, id, inspected).filter(creature => creature.id !== placement?.creature.id).map((creature, index) => {
          const species = SPECIES[creature.speciesId]
          const style = motionStyle(creature, species, index)
          const grounded = species.zone === 'woodland' ||
            ((species.zone === 'sand' || species.zone === 'tidal') && species.motion !== 'flutter')
          const sprite = <span className="eco-sprite" data-grounded={grounded}><CreatureImage id={creature.speciesId} /></span>
          return resting
            ? <div key={creature.id} className="eco-creature eco-creature-art" data-motion={species.motion} style={style} aria-hidden="true">{sprite}</div>
            : <button type="button" key={creature.id} className="eco-creature" data-motion={species.motion}
              style={style} aria-label={species.name} onClick={() => onInspect(creature.id)}>{sprite}</button>
        })}
        {placement && placing === id && <>
          <button type="button" className="eco-position-plot" aria-label="배치할 위치 선택"
            onClick={event => onMove(readPointer(event, SPECIES[placement.creature.speciesId]))} />
          <div className="eco-placement-pin" style={spriteStyle(placement.position, SPECIES[placement.creature.speciesId])} aria-hidden="true">
            <span className="eco-sprite"><CreatureImage id={placement.creature.speciesId} /></span>
          </div>
        </>}
      </div>)}
      <img src={landscapeAsset} className="eco-landscape eco-foreground" alt="" draggable={false} />
    </div>
  </div>
}

function shopRequestId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

function showError(cause: unknown) {
  return cause instanceof Error && !(cause instanceof DOMException) ? cause.message : storageMessage(cause)
}

export function Ecosystem({ data, balance, writing, error, onBuy, onPlace, onHome, onRewards, onRestChange, onDirty }: EcosystemProps) {
  const [panel, setPanel] = useState<'scene' | 'shop' | 'collection' | 'book'>('scene')
  const [detail, setDetail] = useState<CreatureSpeciesId>()
  const [resting, setResting] = useState(false)
  const [habitat, setHabitat] = useState<{ id: Habitat; visit: number }>({ id: 'forest', visit: 0 })
  const [inspectedId, setInspectedId] = useState<string>()
  const [placement, setPlacement] = useState<Placement>()
  const [order, setOrder] = useState<{ id: CreatureSpeciesId; requestId: string }>()
  const [message, setMessage] = useState<{ text: string; error?: boolean }>()
  const pending = useRef(false)
  const purchaseReview = useRef<HTMLElement>(null)
  const placementControl = useRef<HTMLElement>(null)
  const organisms = data ?? []
  const inspected = organisms.find(item => item.id === inspectedId)
  const ordered = order && SPECIES[order.id]
  const owned = new Map<CreatureSpeciesId, number>()
  for (const animal of organisms) owned.set(animal.speciesId, (owned.get(animal.speciesId) ?? 0) + 1)
  const displayed = new Set(habitatOrder.flatMap(id => sceneCreatures(organisms, id, inspectedId).map(item => item.id)))
  const capped = organisms.some(item => item.placed && !displayed.has(item.id))

  useEffect(() => { onDirty(Boolean(order || placement)) }, [order, placement, onDirty])
  useEffect(() => { if (order) purchaseReview.current?.focus() }, [order])
  useEffect(() => { if (placement) placementControl.current?.focus({ preventScroll: true }) }, [placement?.creature.id])
  useEffect(() => () => { onRestChange(false); onDirty(false) }, [onRestChange, onDirty])

  function revealArea(id: Habitat) { setHabitat(previous => ({ id, visit: previous.visit + 1 })) }

  function setRest(value: boolean) {
    setResting(value)
    if (!value) setPanel('scene')
    onRestChange(value)
  }

  function switchPanel(next: typeof panel) {
    if (writing || pending.current || order || placement) return
    setPanel(next)
    setMessage(undefined)
  }

  async function update(action: () => Promise<void>, success: () => void, text: string) {
    if (pending.current || writing) return
    pending.current = true
    setMessage(undefined)
    try { await action(); success(); setMessage({ text }) }
    catch (cause) { setMessage({ text: showError(cause), error: true }) }
    finally { pending.current = false }
  }

  function startPlacement(creature: Creature) {
    revealArea(SPECIES[creature.speciesId].habitat)
    setPlacement({ creature, position: creature.position })
    setMessage(undefined)
    setPanel('scene')
  }

  function movePosition(position: CreaturePosition) {
    setPlacement(previous => previous && { ...previous, position: { x: clamp(position.x), y: clamp(position.y) } })
  }

  function place() {
    if (!placement) return
    const { creature, position } = placement
    void update(() => onPlace(creature, position), () => { setPlacement(undefined); setInspectedId(creature.id) },
      `${SPECIES[creature.speciesId].name}의 위치를 저장했어요.`)
  }

  function store(creature: Creature) {
    void update(() => onPlace(creature, null), () => setInspectedId(undefined), `${SPECIES[creature.speciesId].name}를 보관했어요.`)
  }

  function confirm() {
    if (!order || !ordered || balance === undefined || balance < ordered.cost) return
    void update(() => onBuy(order.id, order.requestId), () => { setOrder(undefined); revealArea(ordered.habitat) },
      `${ordered.name} 구매했습니다. ${HABITATS[ordered.habitat].name}에 배치했어요.`)
  }

  if (resting) return <div className="eco-screen eco-rest">
    <Landscape data={organisms} resting habitat={habitat} onInspect={setInspectedId} onMove={movePosition} />
    <button type="button" onClick={() => setRest(false)}>감상 끝내기</button>
  </div>

  return <div className="eco-screen">
    <div className="eco-top">
      <h1>내 생태계</h1>
      <div className="actions">
        {balance !== undefined && <span className="eco-balance" aria-label={`보유 포인트 ${balance}P`}>{balance}P</span>}
        <button type="button" onClick={onRewards} disabled={writing || !!order || !!placement}>내 보상</button>
        <button type="button" onClick={onHome} disabled={writing || !!order || !!placement}>홈으로</button>
      </div>
    </div>
    <div className="actions eco-nav" aria-label="생태계 메뉴">
      <button type="button" aria-pressed={panel === 'scene'} disabled={writing || !!order || !!placement} onClick={() => switchPanel('scene')}>풍경</button>
      <button type="button" aria-pressed={panel === 'shop'} disabled={writing || !!order || !!placement} onClick={() => switchPanel('shop')}>상점</button>
      <button type="button" aria-pressed={panel === 'collection'} disabled={writing || !!order || !!placement} onClick={() => switchPanel('collection')}>내 생물</button>
      <button type="button" aria-pressed={panel === 'book'} disabled={writing || !!order || !!placement} onClick={() => switchPanel('book')}>도감</button>
      <button type="button" onClick={() => setRest(true)} disabled={writing || !!order || !!placement || !data}>휴식 보기</button>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {!error && !data && <p role="status">생태계를 불러오는 중…</p>}
    {message && <p className={message.error ? 'error callout' : 'success callout'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {panel === 'scene' && <>
      <div className="actions eco-area-nav" aria-label="서식지 이동">
        {habitatOrder.map(id => <button type="button" key={id} aria-pressed={habitat.id === id}
          disabled={!!placement && SPECIES[placement.creature.speciesId].habitat !== id}
          onClick={() => revealArea(id)}>{HABITATS[id].name}</button>)}
      </div>
      <Landscape data={organisms} resting={false} placement={placement} habitat={habitat} inspected={inspectedId}
        onInspect={setInspectedId} onMove={movePosition} />
      {capped && <p className="muted eco-limit">풍경에는 서식지마다 최대 {sceneLimit}마리까지 보여요. 모두 내 생물에서 확인할 수 있어요.</p>}
      {placement ? <section className="panel eco-placement" aria-label="생물 위치 정하기" tabIndex={-1} ref={placementControl}>
        <h2>{SPECIES[placement.creature.speciesId].name} 위치 정하기</h2>
        <p>서식지 안을 누르거나 아래 버튼으로 위치를 정하세요.</p>
        <div className="actions">
          {directionButtons.map(direction => <button type="button" key={direction.name} aria-label={direction.name} title={direction.name}
            disabled={writing} onClick={() => movePosition({ x: placement.position.x + direction.x, y: placement.position.y + direction.y })}>
            {direction.label}
          </button>)}
          <button type="button" className="primary" disabled={writing} onClick={place}>위치 확정</button>
          <button type="button" disabled={writing} onClick={() => setPlacement(undefined)}>취소</button>
        </div>
      </section> : inspected ? <section className="panel eco-inspected" aria-label="생물 정보">
        <div className="eco-top">
          <h2>{SPECIES[inspected.speciesId].name}</h2>
          <button type="button" onClick={() => setInspectedId(undefined)}>정보 닫기</button>
        </div>
        <p>{SPECIES[inspected.speciesId].description}</p>
        <p><SpeciesGrade rarity={SPECIES[inspected.speciesId].rarity} /></p>
        {inspected.placed && <div className="actions">
          <button type="button" onClick={() => setDetail(inspected.speciesId)}>자세히 보기</button>
          <button type="button" disabled={writing} onClick={() => startPlacement(inspected)}>위치 옮기기</button>
          <button type="button" disabled={writing} onClick={() => store(inspected)}>보관하기</button>
        </div>}
      </section> : <p className="muted eco-hint">풍경 속 생물을 눌러 이름과 특징을 살펴보세요.</p>}
    </>}
    {panel === 'shop' && <section aria-labelledby="eco-shop">
      <h2 id="eco-shop">생태계 상점</h2>
      {ordered && <section className="panel eco-purchase" aria-labelledby="eco-purchase-title" tabIndex={-1} ref={purchaseReview}>
        <h3 id="eco-purchase-title">구매 확인</h3>
        <p><strong>{ordered.name}</strong> · {ordered.cost}P 사용</p>
        {balance !== undefined && balance >= ordered.cost ? <p>구매 후 {balance - ordered.cost}P 남아요.</p> :
          <p className="warning">포인트가 부족해요.</p>}
        <div className="actions">
          <button type="button" className="primary" disabled={writing || balance === undefined || balance < ordered.cost}
            onClick={confirm}>구매 확정</button>
          <button type="button" disabled={writing} onClick={() => { setOrder(undefined); setMessage(undefined) }}>취소</button>
        </div>
      </section>}
      <EcosystemCatalog key="shop" book={false} owned={owned} balance={balance}
        locked={writing || !data || !!order || !!error}
        onBuy={id => { setOrder({ id, requestId: shopRequestId() }); setMessage(undefined) }} onView={setDetail} />
    </section>}
    {panel === 'book' && <section aria-labelledby="eco-book">
      <h2 id="eco-book">생물 도감</h2>
      <EcosystemCatalog key="book" book owned={owned} locked={false} onView={setDetail} />
    </section>}
    {panel === 'collection' && <section aria-labelledby="eco-collection">
      <h2 id="eco-collection">내 생물</h2>
      {organisms.length === 0 ? <p>아직 함께 사는 생물이 없어요.</p> : <ul className="eco-collection">
        {speciesOrder.flatMap(speciesId => organisms.filter(item => item.speciesId === speciesId).map((item, index) => {
          const species = SPECIES[speciesId]
          return <li key={item.id} className="panel" aria-label={`${species.name} ${index + 1}`}>
            <CreatureImage id={item.speciesId} lazy />
            <div><h3>{species.name}</h3><p className="muted">{HABITATS[species.habitat].name} · {
              !item.placed ? '보관 중' : displayed.has(item.id) ? '배치됨' : '배치됨 · 풍경 표시 한도'
            }</p></div>
            <div className="actions">
              <button type="button" onClick={() => setDetail(item.speciesId)}>자세히 보기</button>
              <button type="button" className="primary" disabled={writing} onClick={() => startPlacement(item)}>
                {item.placed ? '위치 옮기기' : '다시 배치'}</button>
              {item.placed && <button type="button" disabled={writing} onClick={() => store(item)}>보관하기</button>}
            </div>
          </li>
        }))}
      </ul>}
    </section>}
    {detail && <SpeciesDetail id={detail} onClose={() => setDetail(undefined)} />}
  </div>
}
