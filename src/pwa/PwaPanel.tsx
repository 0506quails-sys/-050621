import { useEffect, useState } from 'react'
import { version } from '../../package.json'
import { askWorker, canApplyUpdate, registerWorker } from './lifecycle'

interface InstallPrompt extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const standalone = () => window.matchMedia('(display-mode: standalone)').matches
  || Boolean((navigator as Navigator & { standalone?: boolean }).standalone)

export function PwaPanel({ blockUpdate, applying, message, onApply }: {
  blockUpdate: boolean
  applying: boolean
  message: string
  onApply: (worker: ServiceWorker) => void
}) {
  const [prompt, setPrompt] = useState<InstallPrompt>()
  const [installed, setInstalled] = useState(standalone)
  const [offlineReady, setOfflineReady] = useState(false)
  const [waiting, setWaiting] = useState<ServiceWorker>()
  const [workerError, setWorkerError] = useState('')
  const [installMessage, setInstallMessage] = useState('')

  useEffect(() => {
    const workers = navigator.serviceWorker
    let live = true
    let request = 0
    const listeners = new AbortController()
    const options = { signal: listeners.signal }
    const onPrompt = (event: Event) => {
      event.preventDefault()
      setPrompt(event as InstallPrompt)
    }
    window.addEventListener('beforeinstallprompt', onPrompt, options)
    window.addEventListener('appinstalled', () => { setInstalled(true); setPrompt(undefined); setInstallMessage('') }, options)

    async function checkOffline() {
      const sequence = ++request
      const controller = workers?.controller
      let ready = false
      if (controller) {
        try {
          const status = await askWorker<{ version: string; ready: boolean }>(controller, 'STATUS')
          ready = status.ready && status.version === version
        } catch { /* An unverified cache is not offline-ready. */ }
      }
      if (live && sequence === request) setOfflineReady(ready)
    }

    workers?.addEventListener('controllerchange', () => void checkOffline(), options)
    window.addEventListener('focus', () => void checkOffline(), options)
    window.addEventListener('offline', () => void checkOffline(), options)
    window.addEventListener('online', () => void checkOffline(), options)
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void checkOffline() }, options)
    void checkOffline()
    registerWorker()?.then(registration => {
      if (!live) return
      function checkWaiting() {
        setWaiting(registration.active ? registration.waiting ?? undefined : undefined)
        void checkOffline()
      }
      function watch(worker: ServiceWorker | null) {
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'redundant' && registration.active && !registration.waiting) {
            setWorkerError('새 버전을 준비하지 못했습니다. 기존 버전으로 계속 사용할 수 있습니다.')
          }
          checkWaiting()
        }, options)
      }
      workers.addEventListener('controllerchange', checkWaiting, options)
      registration.addEventListener('updatefound', () => {
        setWorkerError('')
        watch(registration.installing)
      }, options)
      watch(registration.installing)
      watch(registration.waiting)
      checkWaiting()
    }).catch(() => {
      if (live) setWorkerError('오프라인 파일을 준비하지 못했습니다. 온라인에서 다시 열어 보세요.')
    })
    return () => { live = false; listeners.abort() }
  }, [])

  async function install() {
    if (!prompt) return
    setPrompt(undefined)
    try {
      await prompt.prompt()
      if ((await prompt.userChoice).outcome === 'dismissed') setInstallMessage('설치 요청을 닫았습니다.')
    } catch {
      setInstallMessage('브라우저가 설치 요청을 열지 못했습니다.')
    }
  }

  return <footer className="app-footer">
    {waiting && <section className="panel update-panel" aria-label="앱 업데이트">
      <p><strong>새 버전을 사용할 수 있습니다.</strong></p>
      {canApplyUpdate()
        ? <button type="button" disabled={blockUpdate || applying} onClick={() => onApply(waiting)}>업데이트 적용</button>
        : <p>작업을 마친 뒤 이 앱의 모든 탭과 설치 창을 닫았다가 다시 여세요.</p>}
      {blockUpdate && !applying && <p>경쟁·채점·저장 작업과 미저장 입력을 마친 후 업데이트할 수 있습니다.</p>}
    </section>}
    {message && <p role="status">{message}</p>}
    {workerError && <p role="status">{workerError}</p>}
    <p role="status">{offlineReady ? '오프라인 사용 준비됨' : '오프라인 사용을 처음 준비할 때는 인터넷 연결이 필요합니다.'}</p>
    {prompt && !installed && <button type="button" onClick={() => void install()}>앱 설치</button>}
    <details>
      <summary>앱 정보</summary>
      <p>버전 {version}</p>
      {installed ? <p>설치된 앱으로 사용 중입니다.</p> : !prompt && <p>이 창에서는 설치 요청을 열 수 없습니다. 지원되는 브라우저에서는 메뉴에서 홈 화면에 추가할 수 있습니다.</p>}
      {installMessage && <p role="status">{installMessage}</p>}
    </details>
  </footer>
}
