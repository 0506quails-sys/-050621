import type { Creature, CreaturePosition, CreatureSpeciesId } from './domain/ecosystem'
import { Ecosystem } from './features/Ecosystem'
import { goalDate, nextGoalMidnight, type Goal, type GoalData } from './domain/goals'
import { GoalHome, GoalScreen } from './features/Goals'
import type { TimeSelection, TimeSource } from './domain/timeRecommendation'
import { useOpponentNames, raceNameKey } from './features/opponentNames'
import { formatDuration, formatRecordDate, outcomeLabels, scoreNumber } from './features/presentation'
import { candidateRequests, type OpponentCandidate } from './domain/candidates'
import { isActive, type RaceSession } from './domain/race'
import type { RewardSummary } from './domain/rewards'
import { Rewards } from './features/Rewards'
import { RaceRecord, RaceView } from './features/Race'
import { DailyQuote } from './features/DailyQuote'
import { useRaceCountdown } from './features/useRaceCountdown'
import { selectDailyQuote } from './domain/quotes'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ManualProblemInput, ManualProblemSet, ProblemSet, ProblemTimeSource } from './domain/problems'
import { createRepository, storageMessage } from './storage/repository'
import { RaceChangedError } from './storage/races'
import { ProblemInfo, QuestionTable } from './features/Problems'
import { ManualSetActions, ManualSetEditor, StudySets } from './features/ManualSets'
import { Register } from './features/Register'
import { Restore } from './features/Restore'
import { rememberManualTime, rememberSelection, Simulation, simulationDraftKey, timeFields, type SimulationDraft } from './features/Simulation'
import { useNavigation, type Route } from './navigation'
import { PwaPanel } from './pwa/PwaPanel'
import { applyWorker, startApp } from './pwa/lifecycle'
import './styles.css'

const repository = createRepository()

function App() {
  const navigation = useNavigation()
  const page = navigation.route
  const [drafts, setDrafts] = useState(new Map<string, SimulationDraft>())
  const writePending = useRef(false)
  const updatePending = useRef(false)
  const pendingCandidates = useRef(0)
  const candidateGeneration = useRef(0)
  const startCandidateRequest = useRef(candidateRequests())
  const [generating, setGenerating] = useState(false)
  const [registerDirty, setRegisterDirty] = useState(false)
  const [manualCreateDirty, setManualCreateDirty] = useState(false)
  const [manualEditDirty, setManualEditDirty] = useState(false)
  const [restoreDirty, setRestoreDirty] = useState(false)
  const [goalDirty, setGoalDirty] = useState(false)
  const [goals, setGoals] = useState<GoalData>()
  const [goalsError, setGoalsError] = useState('')
  const [today, setToday] = useState(goalDate)
  const goalRead = useRef(0)
  const [creatures, setCreatures] = useState<Creature[]>()
  const [ecosystemError, setEcosystemError] = useState('')
  const [ecosystemDirty, setEcosystemDirty] = useState(false)
  const [rest, setRest] = useState(false)
  const creatureRead = useRef(0)
  const [rewardDirty, setRewardDirty] = useState(false)
  const [rewards, setRewards] = useState<RewardSummary>()
  const [rewardError, setRewardError] = useState('')
  const rewardRead = useRef(0)
  const [applyingUpdate, setApplyingUpdate] = useState(false)
  const [updateMessage, setUpdateMessage] = useState('')
  const [writing, setWriting] = useState(false)
  const [races, setRaces] = useState<RaceSession[]>()
  const [candidates, setCandidates] = useState<OpponentCandidate[]>()
  const opponentName = useOpponentNames(candidates, races)
  const [personalization, setPersonalization] = useState<boolean>()
  const [candidateError, setCandidateError] = useState('')
  const [raceError, setRaceError] = useState('')
  const [records, setRecords] = useState<ProblemSet[]>()
  const [listError, setListError] = useState('')
  const [reload, setReload] = useState(0)
  const [feedback, setFeedback] = useState<{ route: Route; text: string; error?: boolean }>()
  const [exporting, setExporting] = useState(false)
  const exportLock = useRef(false)
  const main = useRef<HTMLElement>(null)

  async function refreshGoals() {
    const request = ++goalRead.current
    try {
      const data = await repository.goalData()
      if (request === goalRead.current) { setGoals(data); setGoalsError('') }
    } catch (error) {
      if (request === goalRead.current) setGoalsError(storageMessage(error))
    }
  }

  useEffect(() => {
    let midnight: number | undefined
    function refreshGoalDay() {
      window.clearTimeout(midnight)
      const now = Date.now()
      setToday(goalDate(now))
      void refreshGoals()
      midnight = window.setTimeout(refreshGoalDay, Math.max(1, nextGoalMidnight(now) - Date.now()))
    }
    const onVisible = () => { if (!document.hidden) refreshGoalDay() }
    refreshGoalDay()
    window.addEventListener('focus', refreshGoalDay)
    window.addEventListener('pageshow', refreshGoalDay)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearTimeout(midnight)
      window.removeEventListener('focus', refreshGoalDay)
      window.removeEventListener('pageshow', refreshGoalDay)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [reload, page])

  async function writeGoal<T>(write: () => Promise<T>): Promise<T> {
    if (!beginWrite()) throw new Error('저장 작업이 끝난 뒤 다시 시도하세요.')
    try { return await write() }
    finally {
      setToday(goalDate())
      await refreshGoals()
      endWrite()
    }
  }

  const openGoal = (id: string) => navigate({ kind: 'goal', id })
  async function checkGoal(goal: Goal, completed: boolean) {
    setFeedback(undefined)
    try { await writeGoal(() => repository.checkGoal(goal, today, completed)) }
    catch (error) {
      const text = error instanceof Error && !(error instanceof DOMException) ? error.message : storageMessage(error)
      setFeedback({ route: page, text, error: true })
    }
  }

  async function refreshCreatures() {
    const request = ++creatureRead.current
    try {
      const list = await repository.listCreatures()
      if (request === creatureRead.current) { setCreatures(list); setEcosystemError('') }
    } catch (error) {
      if (request === creatureRead.current) setEcosystemError(storageMessage(error))
    }
  }

  useEffect(() => {
    if (page.kind !== 'ecosystem') {
      setRest(false)
      setEcosystemDirty(false)
    }
    if (page.kind !== 'ecosystem') return
    void refreshCreatures()
    const refresh = () => void refreshCreatures()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [page, reload])

  async function writeEcosystem(write: () => Promise<Creature>, spend = false): Promise<void> {
    if (!beginWrite()) throw new Error('저장 작업이 끝난 뒤 다시 시도하세요.')
    try { await write() }
    finally {
      await Promise.all([refreshCreatures(), spend ? refreshRewards() : undefined])
      endWrite()
    }
  }

  const buyCreature = (speciesId: CreatureSpeciesId, requestId: string) =>
    writeEcosystem(() => repository.purchaseCreature(speciesId, requestId), true)
  const placeCreature = (instance: Creature, position: CreaturePosition | null) =>
    writeEcosystem(() => repository.placeCreature(instance.id, instance.revision, position))

  async function refreshRewards() {
    const request = ++rewardRead.current
    try {
      const current = await repository.rewards()
      if (request === rewardRead.current) { setRewards(current); setRewardError('') }
    } catch (error) {
      if (request === rewardRead.current) setRewardError(storageMessage(error))
    }
  }

  useEffect(() => {
    void refreshRewards()
    const refresh = () => void refreshRewards()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [page, reload])

  useEffect(() => {
    let active = true
    let latest = 0
    function refresh() {
      const request = ++latest
      repository.list().then(data => {
        if (!active || request !== latest) return
        setRecords(data)
        setListError('')
      }).catch(error => {
        if (active && request === latest) setListError(storageMessage(error))
      })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { active = false; window.removeEventListener('focus', refresh) }
  }, [page, reload])

  useEffect(() => {
    let current = true
    let latest = 0
    function refresh() {
      const request = ++latest
      repository.races().then(items => {
        if (current && request === latest) { setRaces(items); setRaceError('') }
      }).catch(error => { if (current) setRaceError(storageMessage(error)) })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      current = false
      window.removeEventListener('focus', refresh)
    }
  }, [page, reload])

  useEffect(() => {
    if (page.kind !== 'simulation') return
    let live = true
    let latest = 0
    function refresh() {
      const request = ++latest
      const generation = candidateGeneration.current
      Promise.all([repository.candidates(), repository.personalizationEnabled()]).then(([items, enabled]) => {
        if (live && request === latest && generation === candidateGeneration.current && pendingCandidates.current === 0) {
          setCandidates(items)
          setPersonalization(enabled)
          setCandidateError('')
        }
      }).catch(error => { if (live && request === latest) setCandidateError(storageMessage(error)) })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { live = false; window.removeEventListener('focus', refresh) }
  }, [page, reload])

  async function generateCandidates(id: string, expected: number, source: TimeSelection['source'], templateRevision?: number) {
    if (writePending.current || updatePending.current) return
    const isLatest = startCandidateRequest.current(id)
    candidateGeneration.current++
    pendingCandidates.current++
    setGenerating(true)
    try {
      const generated = await repository.generateCandidates(id, expected, source, templateRevision)
      if (!isLatest() || generated.length === 0) return
      const draftKey = simulationDraftKey(id, templateRevision)
      rememberSelection(draftKey)
      setCandidates(previous => [...generated, ...(previous ?? []).filter(item => item.plan.problemSet.id !== id)])
      rememberManualTime(draftKey)
      const savedTime = timeFields(expected, source)
      setDrafts(previous => new Map(previous).set(draftKey, { ...savedTime, savedTime, roundMemo: previous.get(draftKey)?.roundMemo,
        dirty: Boolean(previous.get(draftKey)?.roundMemo?.trim()) }))
    } catch (error) {
      if (isLatest()) throw error
    } finally {
      pendingCandidates.current--
      if (pendingCandidates.current === 0) setGenerating(false)
    }
  }

  async function togglePersonalization(enabled: boolean) {
    if (!beginWrite()) return
    try {
      await repository.setPersonalization(enabled)
      setPersonalization(enabled)
    } finally { endWrite() }
  }

  function onRaceChanged(race: RaceSession) {
    if (race.status === 'completed') void refreshRewards()
    setRaces(previous => {
      const existing = previous?.find(item => item.id === race.id)
      if (existing && existing.revision > race.revision) return previous
      return [race, ...(previous ?? []).filter(item => item.id !== race.id)].sort((a, b) => b.preparedAt - a.preparedAt)
    })
  }

  async function resumeFromHome(race: RaceSession) {
    const timing = race.timing
    if (race.status !== 'paused' || !timing || !beginWrite()) return
    const at = Date.now()
    const route = navigation.current.current
    setFeedback(undefined)
    try {
      const resume = (revision: number) => repository.updateRace(race.id, revision, { type: 'resume' }, at)
      const resumed = await resume(race.revision).catch(async cause => {
        if (!(cause instanceof RaceChangedError)) throw cause
        const current = await repository.race(race.id)
        // A clock checkpoint can advance the revision without changing the pause.
        if (current?.status !== 'paused' || current.timing?.pausedAt !== timing.pausedAt ||
            current.timing?.activeMilliseconds !== timing.activeMilliseconds) throw cause
        return resume(current.revision)
      })
      onRaceChanged(resumed)
      if (resumed.status !== 'running') throw new Error('경쟁을 이어갈 수 없습니다. 기기 시각을 확인하고 다시 시도하세요.')
      if (navigation.current.current === route) navigation.show({ kind: 'race', id: resumed.id })
    } catch (error) {
      const text = error instanceof Error && !(error instanceof DOMException) ? error.message : storageMessage(error)
      setFeedback({ route, text, error: true })
      setReload(count => count + 1)
    } finally { endWrite() }
  }

  async function prepareRace(candidate: string, id: string, expected: number, source: TimeSource, roundMemo?: string) {
    if (!beginWrite()) return
    try {
      const race = await repository.prepareRace(candidate, id, expected, source, roundMemo)
      onRaceChanged(race)
      if (roundMemo) setDrafts(previous => {
        const snapshot = race.plan.problemSet
        const key = simulationDraftKey(id, snapshot.sourceType === 'manual' ? snapshot.revision : undefined)
        const draft = previous.get(key)
        if (!draft || draft.roundMemo !== roundMemo) return previous
        return new Map(previous).set(key, { ...draft, roundMemo: undefined, dirty: false })
      })
      const current = navigation.current.current
      if (current.kind === 'simulation' && current.id === id) navigation.show({ kind: 'race', id: race.id })
    } catch (error) {
      setReload(count => count + 1)
      throw error
    } finally { endWrite() }
  }

  useEffect(() => {
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }, [page])

  useEffect(() => {
    if (!writing) return
    const protectWrite = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', protectWrite)
    return () => window.removeEventListener('beforeunload', protectWrite)
  }, [writing])

  function beginWrite() {
    if (writePending.current || pendingCandidates.current > 0 || updatePending.current) return false
    writePending.current = true
    setWriting(true)
    return true
  }

  function endWrite() {
    writePending.current = false
    setWriting(false)
  }

  function navigate(destination: Route) {
    if (!writePending.current && !updatePending.current) navigation.show(destination)
  }

  const goHome = () => navigate({ kind: 'home' })

  async function mutateManual(operation: () => Promise<ManualProblemSet>) {
    if (!beginWrite()) throw new Error('저장 작업이 끝난 뒤 다시 시도하세요.')
    try {
      const saved = await operation()
      setRecords(previous => previous && [saved, ...previous.filter(item => item.id !== saved.id)])
      return saved
    } finally {
      setReload(count => count + 1)
      endWrite()
    }
  }

  async function saveManual(input: ManualProblemInput, time: number, source: ProblemTimeSource, original?: ManualProblemSet) {
    const saved = await mutateManual(() => original
      ? repository.updateManual(original.id, original.revision, input, time, source)
      : repository.addManual(input, time, source))
    const current = navigation.current.current
    if (current.kind === 'manual' || (current.kind === 'manual-edit' && current.id === saved.id)) {
      const destination = { kind: 'detail', id: saved.id } as const
      navigation.show(destination, true)
      setFeedback({ route: destination, text: '저장 세트를 저장했습니다.' })
    }
  }

  const problemPage = page.kind === 'detail' || page.kind === 'simulation' || page.kind === 'manual-edit'
  const record = problemPage ? records?.find(item => item.id === page.id) : undefined
  const draftKey = record ? simulationDraftKey(record.id, record.sourceType === 'manual' ? record.revision : undefined) : ''
  const activeRace = races?.find(race => isActive(race.status))
  const viewedRace = page.kind === 'race' ? races?.find(item => item.id === page.id) : undefined
  const mountedRace = activeRace ?? viewedRace
  const quote = selectDailyQuote(today)
  const countdownMain = useRef<HTMLElement>(null)
  const countdownCancel = useRef<() => void>(() => {})
  const countdown = useRaceCountdown({
    race: viewedRace,
    shown: page.kind === 'race',
    async verifyPrepared(id) {
      const latest = await repository.race(id)
      if (latest) onRaceChanged(latest)
      return latest?.status === 'prepared'
    },
    async start(mayStart, signal) {
      if (!viewedRace || !mayStart()) return
      if (!beginWrite()) throw new Error('저장 작업이 끝난 뒤 경쟁 시작을 다시 눌러 주세요.')
      try {
        const latest = await repository.updateRace(viewedRace.id, viewedRace.revision, { type: 'start' }, undefined, undefined, {
          signal,
          allowed: () => {
            const route = navigation.current.current
            return route.kind === 'race' && route.id === viewedRace.id && mayStart()
          },
        })
        onRaceChanged(latest)
      } catch (error) {
        if (error instanceof RaceChangedError) {
          const latest = await repository.race(viewedRace.id)
          if (latest) onRaceChanged(latest)
        }
        if (error instanceof DOMException && !signal.aborted) throw new Error(storageMessage(error))
        throw error
      } finally { endWrite() }
    },
    onError(error) { setFeedback({ route: page, text: error, error: true }) },
  })
  countdownCancel.current = countdown.cancel
  const countdownVisible = countdown.active && page.kind === 'race' && viewedRace?.status === 'prepared'
  useLayoutEffect(() => {
    if (!countdownVisible) return
    const cleanup = navigation.guardBack(() => countdownCancel.current())
    countdownMain.current?.focus()
    return cleanup
  }, [countdownVisible])
  const blockUpdate = !records || !races || Boolean(listError || raceError || activeRace)
    || writing || generating || exporting || registerDirty || manualCreateDirty || manualEditDirty || restoreDirty || rewardDirty || goalDirty || ecosystemDirty
    || records.some(set => (set.sourceType !== 'manual' || !set.archived) &&
      drafts.get(simulationDraftKey(set.id, set.sourceType === 'manual' ? set.revision : undefined))?.dirty)

  async function update(worker: ServiceWorker) {
    if (blockUpdate || updatePending.current || writePending.current || pendingCandidates.current || exportLock.current) return
    updatePending.current = true
    setApplyingUpdate(true)
    setUpdateMessage('새 버전으로 전환하는 중입니다.')
    try {
      await applyWorker(worker, async () => {
        const latest = await repository.races()
        if (latest.some(race => isActive(race.status))) {
          setRaces(latest)
          throw new Error('아직 진행 중인 경쟁이 있습니다. 경쟁과 채점을 마친 뒤 적용하세요.')
        }
      })
    } catch (error) {
      setUpdateMessage(error instanceof Error ? error.message : '업데이트를 적용할 수 없습니다. 다시 시도하세요.')
    } finally {
      updatePending.current = false
      setApplyingUpdate(false)
    }
  }

  async function download() {
    if (exportLock.current || updatePending.current) return
    exportLock.current = true
    setExporting(true)
    setFeedback(undefined)
    try {
      const backup = await repository.backup()
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `study-pace-backup-${backup.exportedAt.replaceAll(':', '-')}.json`
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
      setFeedback({ route: page, text: '백업 다운로드를 요청했습니다. 브라우저의 다운로드 목록을 확인하세요.' })
    } catch (error) {
      setFeedback({ route: page, text: storageMessage(error), error: true })
    } finally {
      setExporting(false)
      exportLock.current = false
    }
  }

  const resting = page.kind === 'ecosystem' && rest

  return <>
    {!resting && !countdownVisible && <header className="masthead">
      <div className="brand">
        <button type="button" className="plain brand-link" disabled={writing} onClick={goHome} aria-label="풀이 노트 홈">
          <img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" width={34} height={34} />풀이 노트
        </button>
        <nav aria-label="주요 메뉴">
          <button type="button" className="plain" aria-current={page.kind === 'home' ? 'page' : undefined}
            disabled={writing} onClick={goHome}>학습</button>
          <button type="button" className="plain" aria-current={page.kind === 'ecosystem' ? 'page' : undefined}
            disabled={writing} onClick={() => navigate({ kind: 'ecosystem' })}>생태계</button>
        </nav>
      </div>
    </header>}
    <main tabIndex={-1} ref={main} inert={applyingUpdate || countdownVisible} hidden={countdownVisible} className={resting ? 'resting-main' : undefined}>
      {feedback?.route === page && <p className={feedback.error ? 'error callout' : 'success callout'}
        role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      {page.kind !== 'home' && !resting && <button type="button" className="plain back-button" aria-label="뒤로" disabled={writing}
        onClick={() => { if (!writePending.current && !updatePending.current) navigation.back() }}>← 뒤로</button>}
      {writing && page.kind !== 'register' && page.kind !== 'restore' && <p role="status">저장 작업을 완료하는 중입니다.</p>}
      {page.kind === 'home' && <>
        <div className="home-daily-grid">
          <GoalHome data={goals} today={today} writing={writing} goalsError={goalsError}
            onList={() => navigate({ kind: 'goals' })} onDetail={openGoal} onCheck={checkGoal} />
          <DailyQuote quote={quote} />
        </div>
        {raceError && <p role="alert" className="error">{raceError}</p>}
        <div className="heading study-heading">
          <h1>문제 세트</h1>
          <div className="actions">
            {activeRace?.status === 'paused' ? <>
              <span className="muted">일시정지 중 · {activeRace.plan.problemSet.title}</span>
              <button type="button" className="primary" disabled={writing} onClick={() => void resumeFromHome(activeRace)}>이어하기</button>
            </> : activeRace && <button type="button" className="primary" disabled={writing}
              onClick={() => navigate({ kind: 'race', id: activeRace.id })}>경쟁 이어하기</button>}
            <button type="button" disabled={exporting} onClick={download}>{exporting ? '내보내는 중…' : '백업 내보내기'}</button>
            <button type="button" disabled={writing || !records || Boolean(listError)} onClick={() => navigate({ kind: 'restore' })}>백업·복원</button>
            <button type="button" disabled={writing} onClick={() => navigate({ kind: 'history' })}>경쟁 기록</button>
          </div>
        </div>
        {listError ? <div className="panel"><p className="error" role="alert">{listError}</p>
          <button onClick={() => { setListError(''); setRecords(undefined); setReload(count => count + 1) }}>목록 다시 불러오기</button></div> :
          !records ? <p role="status">문제 세트를 불러오는 중…</p> :
          <StudySets records={records} writing={writing}
            onDetail={record => navigate({ kind: 'detail', id: record.id })}
            onPrepare={record => navigate({ kind: 'simulation', id: record.id })}
            onCreate={() => navigate({ kind: 'manual' })} onRegister={() => navigate({ kind: 'register' })} />}
      </>}
      {page.kind === 'ecosystem' && <Ecosystem data={creatures} balance={rewardError ? undefined : rewards?.balance}
        writing={writing} error={ecosystemError || rewardError} onBuy={buyCreature} onPlace={placeCreature}
        onHome={goHome} onRewards={() => navigate({ kind: 'rewards' })} onRestChange={setRest} onDirty={setEcosystemDirty} />}
      <div hidden={page.kind !== 'goals' && page.kind !== 'goal'}>
        <GoalScreen data={goals} today={today} writing={writing} goalsError={goalsError}
          visible={page.kind === 'goal' || page.kind === 'goals'}
          goalId={page.kind === 'goal' ? page.id : undefined} onDetail={openGoal} onCheck={checkGoal}
          onLateCheck={(goal, date, completed) => writeGoal(() => repository.setLateGoalCheck(goal, date, completed))}
          onCreate={async (title, input, previewDate) => {
            const goal = await writeGoal(() => repository.createGoal(title, input, previewDate))
            if (navigation.current.current.kind === 'goals') openGoal(goal.id)
          }}
          onEdit={(goal, title, input, previewDate) => writeGoal(() => repository.editGoal(goal, title, input, previewDate))}
          onDelete={goal => writeGoal(() => repository.deleteGoal(goal))}
          onRestore={goal => writeGoal(() => repository.restoreGoal(goal))}
          onReactivate={goal => writeGoal(() => repository.reactivateGoal(goal))}
          onArchive={goal => writeGoal(() => repository.archiveGoal(goal))} onHome={goHome} onDirty={setGoalDirty} />
      </div>
      <div hidden={page.kind !== 'rewards'}>
        <Rewards repository={repository} summary={rewardError ? undefined : rewards} loadError={rewardError} writing={writing}
          beginWrite={beginWrite} endWrite={endWrite} refresh={refreshRewards} onDirty={setRewardDirty} />
      </div>
      <div hidden={page.kind !== 'restore'}>
        <Restore repository={repository} onExport={download} exporting={exporting} available={Boolean(records) && !listError}
          beginWrite={beginWrite} endWrite={endWrite} onDirtyChange={setRestoreDirty} onRestored={() => {
            setRecords(undefined)
            setReload(count => count + 1)
          }} />
      </div>
      <div hidden={page.kind !== 'register'}>
        <Register repository={repository} beginWrite={beginWrite} endWrite={endWrite} onDirtyChange={setRegisterDirty} onSaved={saved => {
          setRecords(previous => previous ? [saved, ...previous] : undefined)
          setReload(count => count + 1)
          // A browser Back during a write can change the view without remounting the form.
          if (navigation.current.current.kind === 'register') {
            const destination = { kind: 'detail', id: saved.id } as const
            navigation.show(destination, true)
            setFeedback({ route: destination, text: '문제 세트를 저장했습니다.' })
          }
        }} />
      </div>
      <div hidden={page.kind !== 'manual'}>
        <ManualSetEditor races={raceError ? undefined : races} writing={writing} visible={page.kind === 'manual'}
          onDirty={setManualCreateDirty} onCancel={() => navigation.back()} onSave={saveManual} />
      </div>
      {page.kind === 'manual-edit' && record?.sourceType === 'manual' && <ManualSetEditor key={record.id}
        current={record} races={raceError ? undefined : races} writing={writing} visible
        onDirty={setManualEditDirty} onCancel={() => navigation.back()} onSave={saveManual} />}
      {page.kind === 'manual-edit' && record && record.sourceType !== 'manual' &&
        <p role="alert">직접 만든 저장 세트만 수정할 수 있어요.</p>}
      {(problemPage && !record) && <p role={listError || records ? 'alert' : 'status'}>
        {listError || (records ? '문제 세트를 찾을 수 없습니다. 목록에서 다시 선택하세요.' : '문제 세트를 불러오는 중…')}
      </p>}
      {page.kind === 'detail' && record && <>
        <h1>문제 세트 상세</h1>
        <section className="panel"><ProblemInfo data={record} total={record.defaultExpectedSeconds} />
          <p className="muted">등록일 <time dateTime={record.createdAt}>
            {new Date(record.createdAt).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })}
          </time></p>
          {(record.sourceType !== 'manual' || !record.archived) &&
            <button type="button" disabled={writing} onClick={() => navigate({ kind: 'simulation', id: record.id })}>
              경쟁자 시뮬레이션 확인
            </button>}
          {activeRace && <button type="button" disabled={writing} className="primary"
            onClick={() => navigate({ kind: 'race', id: activeRace.id })}>경쟁 이어하기</button>}
          {record.sourceType === 'manual' ? <ManualSetActions key={record.id} record={record} writing={writing}
            onEdit={() => navigate({ kind: 'manual-edit', id: record.id })}
            onDuplicate={async () => {
              const copied = await mutateManual(() => repository.duplicateManual(record.id, record.revision))
              const current = navigation.current.current
              if (current.kind === 'detail' && current.id === record.id) {
                navigate({ kind: 'detail', id: copied.id })
              }
            }}
            onArchive={async () => { await mutateManual(() => repository.archiveManual(record.id, record.revision)) }} /> :
            <QuestionTable questions={record.questions} />}
        </section>
      </>}
      {page.kind === 'simulation' && (candidateError || raceError) &&
        <p role="alert" className="error">{candidateError || raceError}</p>}
      {page.kind === 'simulation' && record?.sourceType === 'manual' && record.archived &&
        <p role="status">보관된 저장 세트는 새 경쟁을 준비할 수 없어요.</p>}
      {page.kind === 'simulation' && record && !(record.sourceType === 'manual' && record.archived) && <Simulation key={draftKey} record={record} draft={drafts.get(draftKey)}
        opponentName={opponentName} candidates={candidates?.filter(item => item.plan.problemSet.id === record.id) ?? []}
        races={raceError ? undefined : races} enabled={personalization ?? true}
        disabled={writing || !races || !candidates || personalization === undefined || Boolean(candidateError || raceError)}
        activeRace={Boolean(activeRace)} generating={generating}
        onChange={draft => setDrafts(previous => new Map(previous).set(draftKey, draft))}
        onGenerate={(expected, source) => generateCandidates(record.id, expected, source, record.sourceType === 'manual' ? record.revision : undefined)}
        onPrepare={(id, expected, source, roundMemo) => prepareRace(id, record.id, expected, source, roundMemo)}
        onToggle={togglePersonalization}
        onResume={() => { if (activeRace) navigate({ kind: 'race', id: activeRace.id }) }} />}
      {page.kind === 'history' && <>
        <h1>경쟁 기록</h1>
        {raceError ? <p role="alert" className="error">{raceError}</p> :
          !races ? <p role="status">경쟁 기록을 불러오는 중…</p> :
          !races.some(race => !isActive(race.status)) ? <p>완료하거나 중단한 경쟁이 없습니다.</p> :
          <ul className="cards">{races.filter(race => !isActive(race.status)).map(race => <li className="panel card" key={race.id}>
            <h2><button type="button" className="plain" disabled={writing}
              onClick={() => navigate({ kind: 'race', id: race.id })}>{race.plan.problemSet.title}</button></h2>
            {race.roundMemo && <p className="muted">회차·범위 메모 · {race.roundMemo}</p>}
            <p>{opponentName(raceNameKey(race))} · <span className={`race-outcome ${race.result?.outcome ?? 'cancelled'}`}>
              {outcomeLabels[race.result?.outcome ?? 'cancelled']}
            </span></p>
            {race.result && <p className="record-scores"><span>내 총점 <strong>{scoreNumber.format(race.result.user.total)}</strong></span>
              <span>상대 총점 <strong>{scoreNumber.format(race.result.opponent.total)}</strong></span></p>}
            <time className="muted" dateTime={new Date(race.startedAt ?? race.preparedAt).toISOString()}>
              {formatRecordDate(race.startedAt ?? race.preparedAt)}
            </time>
          </li>)}</ul>}
      </>}
      {page.kind === 'race' && !viewedRace && <p role={raceError || races ? 'alert' : 'status'}>
        {raceError || (races ? '경쟁을 찾을 수 없습니다. 목록에서 다시 선택하세요.' : '경쟁을 불러오는 중…')}
      </p>}
      {mountedRace && <div hidden={viewedRace?.id !== mountedRace.id}>
        <RaceView key={mountedRace.id} race={mountedRace} opponent={opponentName(raceNameKey(mountedRace))} repository={repository} onChanged={onRaceChanged}
          beginWrite={beginWrite} endWrite={endWrite} writing={writing} shown={viewedRace?.id === mountedRace.id}
          onHome={goHome} rewards={rewardError ? undefined : rewards} quote={quote}
          countdownPending={countdown.pending} onStart={() => { setFeedback(undefined); countdown.begin() }} />
      </div>}
      {viewedRace && mountedRace?.id !== viewedRace.id && <RaceRecord race={viewedRace} opponent={opponentName(raceNameKey(viewedRace))} onHome={goHome} />}
    </main>
    {countdownVisible && <main className="race-countdown" tabIndex={-1} ref={countdownMain} aria-label="경쟁 시작 준비 중">
      <DailyQuote quote={quote} variant="countdown" />
      <p className="race-countdown-number" role="timer" aria-live="polite">{countdown.seconds}</p>
      <button type="button" className="plain" onClick={countdown.cancel}>시작 취소</button>
    </main>}
    {!resting && !countdownVisible && <PwaPanel blockUpdate={blockUpdate} applying={applyingUpdate} message={updateMessage}
      onApply={worker => void update(worker)} />}
  </>
}

void startApp(() => createRoot(document.getElementById('root')!).render(<App />))
