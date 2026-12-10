import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { HABITATS, RARITIES, SPECIES, type CreatureSpeciesId, type Habitat, type Rarity } from '../domain/ecosystem'

export const habitatOrder: Habitat[] = ['forest', 'shore', 'sea']
export const speciesOrder = Object.keys(SPECIES) as CreatureSpeciesId[]

export function CreatureImage({ id, detail = false, lazy = false, alt = '' }: {
  id: CreatureSpeciesId
  detail?: boolean
  lazy?: boolean
  alt?: string
}) {
  const species = SPECIES[id]
  const fallback = 'art/creature-unavailable.svg'
  const [failedAsset, setFailedAsset] = useState<string[]>([])
  const sources = detail ? [species.detailAsset, species.asset] : [species.asset]
  const asset = sources.find(path => !failedAsset.includes(path)) ?? fallback
  const text = alt && asset === fallback ? `${species.name} 그림을 불러오지 못했어요` : alt
  return <img src={`${import.meta.env.BASE_URL}${asset}`} alt={text} draggable={false} decoding="async"
    loading={lazy ? 'lazy' : undefined} width={species.artLayout.width} height={species.artLayout.height}
    onError={asset === fallback ? undefined : () => setFailedAsset(previous => [...previous, asset])} />
}

const gradeLabel = '등급은 게임에서 사용하는 수집 등급이에요. 실제 생물의 보전 등급과는 별개예요.'

export function SpeciesGrade({ rarity }: { rarity: Rarity }) {
  return <span className={`eco-grade eco-grade-${rarity}`}>{RARITIES[rarity].name}</span>
}

type SortOrder = 'catalog' | 'price-up' | 'price-down' | 'grade' | 'name'

export function EcosystemCatalog({ book, owned, balance, locked, onBuy, onView }: {
  book: boolean
  owned: Map<CreatureSpeciesId, number>
  balance?: number
  locked: boolean
  onBuy?: (id: CreatureSpeciesId) => void
  onView: (id: CreatureSpeciesId) => void
}) {
  const [name, setName] = useState('')
  const [habitat, setHabitat] = useState<Habitat | ''>('')
  const [rarity, setRarity] = useState<Rarity | ''>('')
  const [affordable, setAffordable] = useState(false)
  const [ownership, setOwnership] = useState('')
  const [sort, setSort] = useState<SortOrder>('catalog')
  const query = name.trim().toLocaleLowerCase('ko')
  const listed = speciesOrder.filter(id => {
    const animal = SPECIES[id]
    return animal.name.toLocaleLowerCase('ko').includes(query) && (!habitat || animal.habitat === habitat) &&
      (!rarity || animal.rarity === rarity) && (!affordable || book || (balance !== undefined && balance >= animal.cost)) &&
      (!ownership || (ownership === 'owned') === owned.has(id))
  })
  if (sort !== 'catalog') listed.sort((a, b) => {
    const first = SPECIES[a]
    const second = SPECIES[b]
    const byName = first.name.localeCompare(second.name, 'ko')
    if (sort === 'price-up') return first.cost - second.cost || byName
    if (sort === 'price-down') return second.cost - first.cost || byName
    if (sort === 'grade') return RARITIES[second.rarity].cost - RARITIES[first.rarity].cost || byName
    return byName
  })

  return <>
    {book && <p className="eco-catalog-count">수집한 종류 <strong>{owned.size} / {speciesOrder.length}종</strong></p>}
    <p className="muted eco-catalog-note">{gradeLabel}</p>
    <fieldset className="eco-filters" disabled={locked}>
      <legend>생물 찾아보기</legend>
      <label>생물 이름 검색<input type="search" value={name} onChange={event => setName(event.target.value)} /></label>
      <div><label htmlFor="eco-catalog-habitat">서식지</label><select id="eco-catalog-habitat" value={habitat} onChange={event => setHabitat(event.target.value as Habitat | '')}>
        <option value="">모든 서식지</option>
        {habitatOrder.map(id => <option key={id} value={id}>{HABITATS[id].name}</option>)}
      </select></div>
      <div><label htmlFor="eco-catalog-rarity">등급</label><select id="eco-catalog-rarity" value={rarity} onChange={event => setRarity(event.target.value as Rarity | '')}>
        <option value="">모든 등급</option>
        {Object.entries(RARITIES).map(([id, grade]) => <option key={id} value={id}>{grade.name}</option>)}
      </select></div>
      <div><label htmlFor="eco-catalog-ownership">보유 여부</label><select id="eco-catalog-ownership" value={ownership} onChange={event => setOwnership(event.target.value)}>
        <option value="">모두</option><option value="owned">보유 중</option><option value="missing">미보유</option>
      </select></div>
      <div><label htmlFor="eco-catalog-sort">정렬</label><select id="eco-catalog-sort" value={sort} onChange={event => setSort(event.target.value as SortOrder)}>
        <option value="catalog">기본순</option><option value="price-up">낮은 가격순</option>
        <option value="price-down">높은 가격순</option><option value="grade">높은 등급순</option><option value="name">이름순</option>
      </select></div>
      {!book && <label className="restore-check eco-affordable"><input type="checkbox" checked={affordable}
        onChange={event => setAffordable(event.target.checked)} />구매 가능한 생물만</label>}
    </fieldset>
    {listed.length ? <ul className="eco-shop-grid">
      {listed.map(id => {
        const species = SPECIES[id]
        const count = owned.get(id) ?? 0
        return <li className="eco-shop-card" key={id} data-species={id}>
          <div className={`eco-card-portrait ${species.habitat}`}><CreatureImage id={id} lazy /></div>
          <h3>{species.name}</h3>
          <p><SpeciesGrade rarity={species.rarity} /> <span>{HABITATS[species.habitat].name}</span></p>
          <p>{book ? (count ? `수집 완료 · 보유 ${count}마리` : '미수집') : `보유 ${count}마리`}</p>
          <div className="eco-buy-row">
            {!book && <strong>{species.cost}P</strong>}
            <div className="actions">
              <button type="button" disabled={locked} onClick={() => onView(id)}>자세히 보기</button>
              {!book && <button type="button" className="primary" disabled={locked || balance === undefined || balance < species.cost}
                onClick={() => onBuy?.(id)}>구매하기</button>}
            </div>
          </div>
        </li>
      })}
    </ul> : <p role="status">조건에 맞는 생물이 없어요.</p>}
  </>
}

export function SpeciesDetail({ id, onClose }: { id: CreatureSpeciesId; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [visible, setVisible] = useState(() => !document.hidden)
  const species = SPECIES[id]
  useEffect(() => {
    dialog.current?.showModal()
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => { document.removeEventListener('visibilitychange', update) }
  }, [])
  return <dialog ref={dialog} className="eco-detail" aria-label="생물 상세" onClose={onClose}>
    <div className="eco-top">
      <h2>{species.name}</h2>
      <button type="button" onClick={() => dialog.current?.close()}>상세 닫기</button>
    </div>
    <div className={`eco-detail-art eco-card-portrait ${species.habitat}`} data-motion={species.motion} data-animate={visible}
      style={{ '--eco-distance': '19px', '--eco-speed': `${10 * species.pace}s` } as CSSProperties}>
      <CreatureImage id={id} detail alt={`${species.name} 일러스트`} />
    </div>
    <p><SpeciesGrade rarity={species.rarity} /> · {HABITATS[species.habitat].name}</p>
    <p>구매 가격 <strong>{species.cost}P</strong></p>
    <p>{species.description}</p>
    <p className="muted">{gradeLabel}</p>
  </dialog>
}
