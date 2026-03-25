import { type Component, createSignal, onCleanup, createMemo } from 'solid-js'
import { appStore } from '../../store/app.store'
import styles from './TimelineBar.module.css'

const SPEED_OPTIONS = [0.25, 0.5, 1, 2, 5, 10, 50, 100] as const

const TimelineBar: Component = () => {
  let scrubberRef: HTMLDivElement | undefined

  const [isDragging, setIsDragging] = createSignal(false)
  const [hoverProgress, setHoverProgress] = createSignal<number | null>(null)

  // ── Derived state from TimeMachine ──

  const state = () => appStore.timelineState()
  const isLive = () => state().mode === 'live'
  const isPlaying = () => state().playing
  const hasRange = () => state().range !== null

  /** Scrubber progress 0..1. In live mode or no range, sits at 1 (rightmost). */
  const progress = createMemo(() => {
    const s = state()
    if (s.mode === 'live' || !s.range) return 1
    const { start, end } = s.range
    const span = end - start
    if (span <= 0) return 1
    return Math.max(0, Math.min(1, (s.currentTime - start) / span))
  })

  /** Formatted time display: HH:MM:SS UTC */
  const timeDisplay = createMemo(() => {
    const t = state().currentTime
    return new Date(t).toISOString().slice(11, 19)
  })

  /** Formatted date display for history mode: YYYY-MM-DD */
  const dateDisplay = createMemo(() => {
    if (isLive()) return null
    const t = state().currentTime
    return new Date(t).toISOString().slice(0, 10)
  })

  // ── Clock tick for live mode (fallback if TimeMachine state broadcast is slow) ──

  const [liveTime, setLiveTime] = createSignal(formatTimeUTC())
  const clockTimer = setInterval(() => {
    if (isLive()) setLiveTime(formatTimeUTC())
  }, 1000)
  onCleanup(() => clearInterval(clockTimer))

  // ── Playback controls ──

  const handleStepBack = () => {
    window.api?.timelineStep('backward')
  }

  const handleRewind = () => {
    // Seek backward 5 minutes from current position
    const s = state()
    const target = s.currentTime - 5 * 60_000
    window.api?.timelineSeek(target)
  }

  const handlePlayPause = () => {
    if (isLive()) {
      // Transition: live -> history mode, then play
      window.api?.timelineSetMode('history')
      // Small delay to let mode change propagate, then start playback
      setTimeout(() => window.api?.timelinePlay(), 50)
      return
    }

    if (isPlaying()) {
      window.api?.timelinePause()
    } else {
      window.api?.timelinePlay()
    }
  }

  const handleFastForward = () => {
    // Seek forward 5 minutes from current position
    const s = state()
    const target = s.currentTime + 5 * 60_000
    window.api?.timelineSeek(target)
  }

  const handleStepForward = () => {
    window.api?.timelineStep('forward')
  }

  const handleGoLive = () => {
    window.api?.timelineSetMode('live')
  }

  const cycleSpeed = () => {
    const current = state().speed
    const idx = SPEED_OPTIONS.indexOf(current as typeof SPEED_OPTIONS[number])
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length]
    window.api?.timelineSetSpeed(next)
  }

  // ── Scrubber interaction ──

  const getProgressFromEvent = (e: MouseEvent | PointerEvent): number => {
    if (!scrubberRef) return 0
    const rect = scrubberRef.getBoundingClientRect()
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
  }

  const seekToProgress = (p: number) => {
    const s = state()
    if (!s.range) return
    const { start, end } = s.range
    const timestamp = start + p * (end - start)
    window.api?.timelineSeek(timestamp)
  }

  const handleScrubberPointerDown = (e: PointerEvent) => {
    if (!hasRange()) return
    e.preventDefault()
    setIsDragging(true)

    // If in live mode, switch to history first
    if (isLive()) {
      window.api?.timelineSetMode('history')
    }

    const p = getProgressFromEvent(e)
    seekToProgress(p)

    // Capture pointer for reliable drag
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }

  const handleScrubberPointerMove = (e: PointerEvent) => {
    if (isDragging()) {
      const p = getProgressFromEvent(e)
      seekToProgress(p)
    } else if (scrubberRef && hasRange()) {
      // Show hover indicator
      const p = getProgressFromEvent(e)
      setHoverProgress(p)
    }
  }

  const handleScrubberPointerUp = () => {
    setIsDragging(false)
  }

  const handleScrubberPointerLeave = () => {
    if (!isDragging()) setHoverProgress(null)
  }

  /** Format hover time for tooltip */
  const hoverTime = createMemo(() => {
    const hp = hoverProgress()
    const s = state()
    if (hp === null || !s.range) return null
    const { start, end } = s.range
    const t = start + hp * (end - start)
    return new Date(t).toISOString().slice(11, 19)
  })

  return (
    <div class={styles.timeline} classList={{ [styles.historyMode]: !isLive() }}>
      {/* Transport controls */}
      <div class={styles.controls}>
        <button
          type="button"
          class={styles.controlBtn}
          title="Step back 1 min"
          onClick={handleStepBack}
        >
          &#x23EE;
        </button>
        <button
          type="button"
          class={styles.controlBtn}
          title="Rewind 5 min"
          onClick={handleRewind}
        >
          &#x23EA;
        </button>
        <button
          type="button"
          class={`${styles.controlBtn} ${styles.playBtn}`}
          title={isPlaying() ? 'Pause' : isLive() ? 'Enter history playback' : 'Play'}
          onClick={handlePlayPause}
        >
          {isPlaying() ? '\u23F8' : '\u25B6'}
        </button>
        <button
          type="button"
          class={styles.controlBtn}
          title="Fast forward 5 min"
          onClick={handleFastForward}
        >
          &#x23E9;
        </button>
        <button
          type="button"
          class={styles.controlBtn}
          title="Step forward 1 min"
          onClick={handleStepForward}
        >
          &#x23ED;
        </button>
      </div>

      {/* Scrubber */}
      <div
        class={styles.scrubber}
        ref={scrubberRef}
        onPointerDown={handleScrubberPointerDown}
        onPointerMove={handleScrubberPointerMove}
        onPointerUp={handleScrubberPointerUp}
        onPointerLeave={handleScrubberPointerLeave}
      >
        <div class={styles.track}>
          <div
            class={styles.trackFill}
            style={{ width: `${progress() * 100}%` }}
          />
          <div
            class={styles.cursor}
            classList={{
              [styles.cursorDragging]: isDragging(),
              [styles.cursorLive]: isLive()
            }}
            style={{ left: `${progress() * 100}%` }}
          />
          {/* Hover indicator */}
          {hoverProgress() !== null && !isDragging() && (
            <div
              class={styles.hoverLine}
              style={{ left: `${(hoverProgress() ?? 0) * 100}%` }}
            >
              {hoverTime() && (
                <span class={styles.hoverTooltip}>{hoverTime()}</span>
              )}
            </div>
          )}
        </div>
        {/* Range labels when in history mode */}
        {!isLive() && state().range && (
          <div class={styles.rangeLabels}>
            <span>{formatTimestamp(state().range?.start ?? 0)}</span>
            <span>{formatTimestamp(state().range?.end ?? 0)}</span>
          </div>
        )}
      </div>

      {/* Speed control */}
      <button
        type="button"
        class={styles.speedBtn}
        classList={{ [styles.speedActive]: state().speed !== 1 }}
        onClick={cycleSpeed}
        title={`Playback speed: ${state().speed}x (click to cycle)`}
      >
        {state().speed}x
      </button>

      {/* LIVE button */}
      <button
        type="button"
        class={styles.liveBtn}
        classList={{ [styles.active]: isLive() }}
        onClick={handleGoLive}
        title={isLive() ? 'Currently live' : 'Return to live'}
      >
        <span class={styles.liveDot} />
        LIVE
      </button>

      {/* Time display */}
      <div class={styles.timeBlock}>
        {dateDisplay() && (
          <span class={styles.dateDisplay}>{dateDisplay()}</span>
        )}
        <span class={styles.timeDisplay}>
          {isLive() ? liveTime() : timeDisplay()}
        </span>
      </div>
    </div>
  )
}

function formatTimeUTC(): string {
  return new Date().toISOString().slice(11, 19)
}

function formatTimestamp(ms: number): string {
  return new Date(ms).toISOString().slice(11, 19)
}

export default TimelineBar
