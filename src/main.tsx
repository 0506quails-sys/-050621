import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ProblemSet } from './domain/problems'
import { createRepository, storageMessage } from './storage/repository'
import { Counts, duration, ProblemInfo, QuestionTable } from './features/Problems'
import { Register } from './features/Register'
import { Restore } from './features/Restore'
import './styles.css'

const repository = createRepository()
type Page = { kind: 'home' } | { kind: 'register' } | { kind: 'restore' } | { kind: 'detail'; record: ProblemSet }

function App() {
  const [page, setPage] = useState<Page>({ kind: 'home' })
  const [records, setRecords] = useState<ProblemSet[]>()
  const [listError, setListError] = useState('')
  const [reload, setReload] = useState(0)
  const [notice, setNotice] = useState('')
  const [backupError, setBackupError] = useState('')
  const [exporting, setExporting] = useState(false)
  const exportLock = useRef(false)
  const main = useRef<HTMLElement>(null)

  useEffect(() => {
    let active = true
    repository.list().then(data => {
      if (!active) return
      setRecords(data)
      setListError('')
    }).catch(error => {
      if (active) setListError(storageMessage(error))
    })
    return () => { active = false }
  }, [reload])

  function navigate(destination: Page, message = '') {
    setNotice(message)
    setBackupError('')
    setPage(destination)
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }

  async function download() {
    if (exportLock.current) return
    exportLock.current = true
    setExporting(true)
    setNotice('')
    setBackupError('')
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
      setNotice('백업 다운로드를 요청했습니다. 브라우저의 다운로드 목록을 확인하세요.')
    } catch (error) {
      setBackupError(storageMessage(error))
    } finally {
      setExporting(false)
      exportLock.current = false
    }
  }

  return <>
    <header className="masthead"><div className="brand"><span aria-hidden="true">✦</span> 풀이 노트</div></header>
    <main tabIndex={-1} ref={main}>
      {notice && <p className="success callout" role="status">{notice}</p>}
      {backupError && <p className="error callout" role="alert">{backupError}</p>}
      {page.kind === 'home' && <>
        <div className="heading">
          <div><h1>문제 세트</h1><p className="intro">문제 메타데이터와 풀이 계획을 이 브라우저에 보관하세요.</p></div>
          <div className="actions">
            <button type="button" disabled={exporting} onClick={download}>{exporting ? '내보내는 중…' : '백업 내보내기'}</button>
            <button type="button" disabled={!records || Boolean(listError)} onClick={() => navigate({ kind: 'restore' })}>백업·복원</button>
            <button type="button" className="primary" onClick={() => navigate({ kind: 'register' })}>새 문제 세트</button>
          </div>
        </div>
        {listError ? <div className="panel"><p className="error" role="alert">{listError}</p>
          <button onClick={() => { setListError(''); setRecords(undefined); setReload(count => count + 1) }}>목록 다시 불러오기</button></div> :
          !records ? <p role="status">문제 세트를 불러오는 중…</p> :
          records.length === 0 ? <section className="panel empty"><div className="empty-icon" aria-hidden="true">▤</div>
            <h2>아직 등록한 문제 세트가 없어요</h2><p>GPT에서 받은 JSON을 붙여넣거나 파일로 선택해 첫 문제 세트를 등록하세요.</p></section> :
          <ul className="cards">{records.map(record => <li className="panel card" key={record.id}>
            <p className="subject">{record.subject}</p><h2><button className="plain" type="button"
              onClick={() => navigate({ kind: 'detail', record })}>{record.title}</button></h2>
            <Counts questions={record.questions} />
            <p className="expected"><strong>기본 예상 시간</strong> {duration(record.defaultExpectedSeconds)}</p>
          </li>)}</ul>}
      </>}
      {page.kind === 'restore' && <Restore repository={repository} onBack={() => navigate({ kind: 'home' })}
        onExport={download} exporting={exporting} onRestored={() => {
          setRecords(undefined)
          setReload(count => count + 1)
        }} />}
      {page.kind === 'register' && <Register repository={repository} onBack={() => navigate({ kind: 'home' })}
        onSaved={record => {
          setRecords(previous => previous ? [record, ...previous] : undefined)
          setReload(count => count + 1)
          navigate({ kind: 'detail', record }, '문제 세트를 저장했습니다.')
        }} />}
      {page.kind === 'detail' && <>
        <button className="plain" type="button" onClick={() => navigate({ kind: 'home' })}>문제 세트 목록</button>
        <h1>문제 세트 상세</h1>
        <section className="panel"><ProblemInfo data={page.record} total={page.record.defaultExpectedSeconds} />
          <p className="muted">등록일 <time dateTime={page.record.createdAt}>
            {new Date(page.record.createdAt).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })}
          </time></p>
          <QuestionTable questions={page.record.questions} />
        </section>
      </>}
    </main>
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
