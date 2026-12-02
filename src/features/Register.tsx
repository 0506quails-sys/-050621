import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { expectedSeconds, type ProblemSet } from '../domain/problems'
import { parseInput, MAX_BYTES } from '../validation/input'
import { storageMessage, type Repository } from '../storage/repository'
import { ProblemInfo, QuestionTable } from './Problems'
import { sampleJson } from './sample'

export function Register({ repository, onSaved, beginWrite, endWrite, onDirtyChange }: {
  repository: Pick<Repository, 'add'>; onSaved: (record: ProblemSet) => void; beginWrite?: () => boolean; endWrite?: () => void; onDirtyChange?: (dirty: boolean) => void
}) {
  const [source, setSource] = useState('')
  const [result, setResult] = useState<ReturnType<typeof parseInput>>()
  const [minutes, setMinutes] = useState('')
  const [seconds, setSeconds] = useState('0')
  const [fileError, setFileError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [timeError, setTimeError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const saving = useRef(false)
  const fileSequence = useRef(0)
  const timeInput = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLElement>(null)

  useEffect(() => {
    onDirtyChange?.(reading || source !== '' || minutes !== '' || seconds !== '0')
  }, [onDirtyChange, reading, source, minutes, seconds])

  function setInput(value: string) {
    fileSequence.current++
    setReading(false)
    setSource(value)
    setResult(undefined)
    setFileError('')
    setSaveError('')
  }

  function showResult(value: string) {
    setResult(parseInput(value))
    requestAnimationFrame(() => preview.current?.focus())
  }

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const sequence = ++fileSequence.current
    setResult(undefined)
    setFileError('')
    setSaveError('')
    if (file.size > MAX_BYTES) {
      setReading(false)
      setFileError('파일이 512 KiB를 초과합니다. 파일을 나누세요.')
      return
    }
    setReading(true)
    try {
      const contents = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (fileSequence.current !== sequence) return
      setInput(contents)
      showResult(contents)
    } catch (error) {
      if (fileSequence.current !== sequence) return
      setFileError(error instanceof TypeError ? 'UTF-8 JSON 파일을 선택하세요.' : '파일을 읽을 수 없습니다. 다시 선택하세요.')
    } finally {
      if (fileSequence.current === sequence) setReading(false)
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving.current || reading || !result?.data) return
    setTimeError('')
    setSaveError('')
    let total: number
    try {
      total = expectedSeconds(minutes, seconds)
    } catch (error) {
      setTimeError((error as Error).message)
      timeInput.current?.focus()
      return
    }
    if (beginWrite && !beginWrite()) return
    saving.current = true
    setBusy(true)
    let record: ProblemSet
    try {
      record = await repository.add(result.data, total)
    } catch (error) {
      setSaveError(storageMessage(error))
      return
    } finally {
      saving.current = false
      setBusy(false)
      endWrite?.()
    }
    setInput('')
    setMinutes('')
    setSeconds('0')
    onSaved(record)
  }

  return <>
    <h1>새 문제 세트 등록</h1>
    <p className="intro">GPT에서 받은 문제 메타데이터를 확인한 뒤 전체 예상 시간을 입력하세요.</p>
    <form noValidate onSubmit={save}>
      <section className="panel" aria-labelledby="input-title">
        <h2 id="input-title">문제 JSON</h2>
        <div className="actions"><label className="file-button">JSON 파일 선택
          <input type="file" accept=".json,application/json,text/plain" onChange={selectFile} disabled={busy} />
        </label></div>
        <label className="field-label" htmlFor="source">JSON 붙여넣기</label>
        <textarea id="source" value={source} onChange={event => setInput(event.target.value)} spellCheck={false}
          placeholder="{ … }" rows={8} disabled={busy} />
        <div className="actions">
          <button type="button" className="primary" disabled={busy || reading || !source.trim()} onClick={() => {
            setFileError('')
            showResult(source)
          }}>입력 검증</button>
          {reading && <span role="status">파일 읽는 중…</span>}
        </div>
        <details><summary>형식 예시와 번호 규칙</summary>
          <p>문항 번호 양끝의 공백을 제거합니다. 숫자는 양의 안전 정수일 때 문자열로 바뀝니다. “01”과 “1”은 서로 다른 번호이며 “3-1”도 사용할 수 있습니다.</p>
          <pre>{sampleJson}</pre>
        </details>
        {fileError && <p className="error" role="alert">{fileError}</p>}
      </section>
      {result && <section className="panel" tabIndex={-1} ref={preview} aria-labelledby="preview-title">
        <h2 id="preview-title">검증 결과</h2>
        {result.errors.length > 0 && <div role="alert" className="error"><strong>입력을 수정하세요</strong>
          <ul>{result.errors.map(message => <li key={message}>{message}</li>)}</ul></div>}
        {result.warnings.length > 0 && <div className="warning"><strong>저장하지 않는 필드</strong>
          <ul>{result.warnings.map(message => <li key={message}>{message}</li>)}</ul></div>}
        {result.data && <>
          <p className="success" role="status">검증을 통과했습니다.</p>
          <h3>저장할 문제 정보</h3>
          <ProblemInfo data={result.data} />
          <p className="muted">정규화한 문항 번호입니다. 예를 들어 숫자 1은 “1”이 되고, 문자열 “01”은 그대로 유지됩니다.</p>
          <QuestionTable questions={result.data.questions} />
        </>}
      </section>}
      <section className="panel" aria-labelledby="time-title">
        <h2 id="time-title">전체 예상 시간</h2>
        <p id="time-help" className="muted">직접 입력한 시간을 문제 세트의 기본 예상 시간으로 저장합니다. GPT 추정 시간은 참고용입니다.</p>
        <div className="time-fields">
          <label>분<input ref={timeInput} type="text" inputMode="numeric" value={minutes}
            aria-describedby={timeError ? 'time-help time-error' : 'time-help'} aria-invalid={Boolean(timeError)}
            onChange={event => { setMinutes(event.target.value); setTimeError('') }} disabled={busy} /></label>
          <label>초<input type="text" inputMode="numeric" value={seconds}
            aria-describedby={timeError ? 'time-help time-error' : 'time-help'} aria-invalid={Boolean(timeError)}
            onChange={event => { setSeconds(event.target.value); setTimeError('') }} disabled={busy} /></label>
        </div>
        {timeError && <p id="time-error" className="error" role="alert">{timeError}</p>}
        {saveError && <p className="error" role="alert">{saveError}</p>}
        <button type="submit" className="primary" disabled={!result?.data || busy || reading}>
          {busy ? '저장 중…' : '문제 세트 저장'}
        </button>
      </section>
    </form>
  </>
}
