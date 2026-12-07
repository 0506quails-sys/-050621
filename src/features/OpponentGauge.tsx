import { useLayoutEffect, useRef } from 'react'

const duration = 500
const percent = new Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 1 })

interface FillAnimation {
  fill: Animation
  edge: Animation
  from: number
  to: number
}

export function OpponentGauge({ completed, total, shown, live, phase }: {
  completed: number
  total: number
  shown: boolean
  live: boolean
  phase: 'running' | 'paused' | 'settled'
}) {
  const fillRef = useRef<HTMLSpanElement>(null)
  const edgeRef = useRef<HTMLSpanElement>(null)
  const last = useRef<{ target: number; shown: boolean } | undefined>(undefined)
  const animation = useRef<FillAnimation | undefined>(undefined)
  const target = completed / total

  function stopAnimation() {
    animation.current?.fill.cancel()
    animation.current?.edge.cancel()
    animation.current = undefined
  }

  useLayoutEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const events = ['focus', 'pageshow'] as const
    for (const event of events) window.addEventListener(event, stopAnimation)
    document.addEventListener('visibilitychange', stopAnimation)
    if (preference.addEventListener) preference.addEventListener('change', stopAnimation)
    else preference.addListener(stopAnimation)
    return () => {
      for (const event of events) window.removeEventListener(event, stopAnimation)
      document.removeEventListener('visibilitychange', stopAnimation)
      if (preference.removeEventListener) preference.removeEventListener('change', stopAnimation)
      else preference.removeListener(stopAnimation)
      stopAnimation()
    }
  }, [])

  useLayoutEffect(() => {
    const fill = fillRef.current!
    const edge = edgeRef.current!
    const previous = last.current
    const moving = animation.current
    last.current = { target, shown }
    fill.style.width = `${target * 100}%`

    if (!shown || !previous?.shown || phase === 'settled' || document.visibilityState !== 'visible' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof fill.animate !== 'function') {
      stopAnimation()
      return
    }

    if (target !== previous.target) {
      const progress = moving?.fill.effect?.getComputedTiming().progress ?? 0
      const from = moving ? moving.from + (moving.to - moving.from) * progress : previous.target
      stopAnimation()
      if (!live || target < previous.target) return

      const options = { duration, easing: 'linear', fill: 'both' } as const
      const fillMotion = fill.animate([{ width: `${from * 100}%` }, { width: `${target * 100}%` }], options)
      const edgeMotion = edge.animate([
        { opacity: 0 }, { opacity: 0.8, offset: 0.24 }, { opacity: 0.55, offset: 0.7 }, { opacity: 0 },
      ], options)
      animation.current = { fill: fillMotion, edge: edgeMotion, from, to: target }
      fillMotion.onfinish = () => {
        if (animation.current?.fill === fillMotion) stopAnimation()
      }
    }

    const current = animation.current
    if (phase === 'paused') {
      current?.fill.pause()
      current?.edge.pause()
    } else if (current?.fill.playState === 'paused') {
      current.fill.play()
      current.edge.play()
    }
  }, [target, shown, live, phase])

  const label = `상대 완료 ${completed}/${total}문제 · ${percent.format(target)}`
  return <>
    <p className="opponent-gauge-label">{label}</p>
    <progress className="opponent-gauge-semantic" max={total} value={completed}
      aria-label="경쟁자 완료 문항" aria-valuetext={label} />
    <div className="opponent-gauge" aria-hidden="true">
      <span className="opponent-gauge-fill" ref={fillRef}>
        <span className="opponent-gauge-edge" ref={edgeRef} />
      </span>
    </div>
  </>
}
