import { useEffect, useRef, useState, type FormEvent } from 'react'
import { MAX_REWARD_NAME, WIN_POINTS, type RewardItem, type RewardQuote, type RewardSummary } from '../domain/rewards'
import { storageMessage } from '../storage/repository'
import type { RewardRepository } from '../storage/rewards'
import { formatRecordDate } from './presentation'

export function RewardGoal({ summary }: { summary?: RewardSummary }) {
  const goal = summary?.goal
  if (!goal) return null
  const missing = Math.max(0, goal.points - summary.balance)
  return <p className="reward-goal"><strong>목표: {goal.name}</strong><br />
    {goal.points}P 중 {Math.min(goal.points, summary.balance)}P 모음 · {missing > 0
      ? `${missing}P 부족 · ${Math.ceil(missing / WIN_POINTS)}승 더 필요`
      : '교환할 수 있어요'}
  </p>
}

export function Rewards({ repository, summary, loadError, writing, beginWrite, endWrite, refresh, onDirty }: {
  repository: RewardRepository
  summary?: RewardSummary
  loadError: string
  writing: boolean
  beginWrite: () => boolean
  endWrite: () => void
  refresh: () => Promise<void>
  onDirty: (dirty: boolean) => void
}) {
  const [name, setName] = useState('')
  const [points, setPoints] = useState('')
  const [editing, setEditing] = useState<RewardItem>()
  const [confirm, setConfirm] = useState<{ kind: 'delete'; item: RewardItem } | { kind: 'exchange'; quote: RewardQuote }>()
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>()
  const saving = useRef(false)
  const confirmPanel = useRef<HTMLElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (confirm) confirmPanel.current?.focus()
  }, [confirm])
  useEffect(() => {
    if (editing) nameInput.current?.focus()
  }, [editing])

  useEffect(() => onDirty(Boolean(name || points || editing || confirm)), [name, points, editing, confirm, onDirty])

  function clearForm() { setEditing(undefined); setName(''); setPoints('') }

  async function write(action: () => Promise<void>, success: () => void, text: string) {
    if (saving.current || !beginWrite()) return
    saving.current = true
    setFeedback(undefined)
    try {
      await action()
      success()
      setFeedback({ text })
    } catch (error) {
      setFeedback({ text: error instanceof Error && !(error instanceof DOMException) ? error.message : storageMessage(error), error: true })
    } finally {
      await refresh()
      saving.current = false
      endWrite()
    }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    void write(() => repository.saveReward(name, /^\d+$/.test(points.trim()) ? Number(points) : NaN, editing),
      clearForm, editing ? '보상을 수정했습니다.' : '보상을 등록했습니다.')
  }

  function confirmAction() {
    if (!confirm) return
    if (confirm.kind === 'delete') {
      void write(() => repository.deleteReward(confirm.item), () => {
        if (editing?.id === confirm.item.id) clearForm()
        setConfirm(undefined)
      }, '보상을 삭제했습니다.')
    } else {
      void write(() => repository.exchangeReward(confirm.quote), () => setConfirm(undefined), '보상을 교환했습니다.')
    }
  }

  return <>
    <h1>내 보상</h1>
    <section className="panel">
      {summary && <h2>보유 포인트 {summary.balance}P</h2>}
      {loadError && <p className="error" role="alert">{loadError}</p>}
      {!summary && !loadError && <p role="status">보상을 불러오는 중…</p>}
      <p>경쟁에서 이기면 {WIN_POINTS}P가 쌓입니다. 보상 포인트는 경기 총점과 별도로 표시됩니다.</p>
      <RewardGoal summary={summary} />
      {summary?.goal && <button type="button" disabled={writing || !!confirm} onClick={() =>
        void write(() => repository.setRewardGoal(null), () => {}, '목표를 해제했습니다.')}>목표 해제</button>}
    </section>
    {feedback && <p className={feedback.error ? 'error callout' : 'success callout'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    {summary && <>
      {confirm && <section ref={confirmPanel} tabIndex={-1} className="panel reward-confirm" aria-labelledby="reward-confirm-title">
        <h2 id="reward-confirm-title">{confirm.kind === 'exchange' ? '보상을 교환할까요?' : '보상을 삭제할까요?'}</h2>
        {confirm.kind === 'exchange' ? <>
          <p><strong>{confirm.quote.item.name}</strong> · {confirm.quote.item.points}P 차감</p>
          <p>교환 후 잔액 {confirm.quote.balance - confirm.quote.item.points}P</p>
        </> : <p>{confirm.item.name}</p>}
        <div className="actions">
          <button type="button" className="primary" disabled={writing} onClick={confirmAction}>
            {confirm.kind === 'exchange' ? '교환 확정' : '삭제 확정'}
          </button>
          <button type="button" disabled={writing} onClick={() => setConfirm(undefined)}>취소</button>
        </div>
      </section>}
      <form className="panel reward-form" onSubmit={save}>
        <h2>{editing ? '보상 수정' : '보상 등록'}</h2>
        <fieldset disabled={writing || !!confirm}>
          <label>보상 이름<input ref={nameInput} value={name} maxLength={MAX_REWARD_NAME} onChange={event => setName(event.target.value)} required /></label>
          <label>필요한 포인트<input inputMode="numeric" value={points} onChange={event => setPoints(event.target.value)} required /></label>
          <div className="actions">
            <button type="submit" className="primary">{editing ? '수정 저장' : '등록하기'}</button>
            {editing && <button type="button" onClick={clearForm}>수정 취소</button>}
          </div>
        </fieldset>
      </form>
      <section className="panel">
        <h2>등록한 보상</h2>
        {summary.items.length === 0 && <p>원하는 보상을 직접 등록하고 목표를 정해 보세요.</p>}
        <ul className="reward-items">{summary.items.map(item => <li key={item.id}>
          <h3>{item.name} <span className="muted">{item.points}P</span></h3>
          {summary.balance < item.points && <p>{item.points - summary.balance}P 부족</p>}
          <div className="actions">
            <button type="button" className="primary" disabled={writing || !!confirm || summary.balance < item.points} onClick={() => {
              setFeedback(undefined)
              setConfirm({ kind: 'exchange', quote: { item, balance: summary.balance, ledgerSize: summary.ledgerSize } })
            }}>교환하기</button>
            <button type="button" disabled={writing || !!confirm || summary.goal?.id === item.id}
              onClick={() => void write(() => repository.setRewardGoal(item), () => {}, '목표 보상을 선택했습니다.')}>
              {summary.goal?.id === item.id ? '목표 보상' : '목표로 설정'}
            </button>
            <button type="button" disabled={writing || !!confirm} onClick={() => {
              setEditing(item); setName(item.name); setPoints(String(item.points))
            }}>수정</button>
            <button type="button" disabled={writing || !!confirm} onClick={() => setConfirm({ kind: 'delete', item })}>삭제</button>
          </div>
        </li>)}</ul>
      </section>
      <section className="panel">
        <h2>교환 내역</h2>
        {summary.exchanges.length === 0 ? <p>아직 교환 내역이 없습니다.</p> :
          <ul className="reward-items">{summary.exchanges.map(exchange => <li key={exchange.id}>
            <strong>{exchange.name}</strong> · 사용 {exchange.points}P · {formatRecordDate(exchange.at)}
          </li>)}</ul>}
      </section>
    </>}
  </>
}
