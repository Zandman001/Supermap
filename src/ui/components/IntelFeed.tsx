/**
 * IntelFeed - Global Intelligence Feed overlay.
 * Terminal-style scrolling event log overlaid on the bottom-left of the globe.
 */

import { type Component, For, Show, createEffect, onCleanup } from 'solid-js'
import { appStore } from '../../store/app.store'
import type { IntelEvent } from '../../store/app.store'
import styles from './IntelFeed.module.css'

const CATEGORY_COLORS: Record<IntelEvent['category'], string> = {
  seismic: 'var(--color-earthquake)',
  military: 'var(--color-military)',
  aviation: 'var(--color-flight)',
  maritime: 'var(--color-ship)',
  environmental: 'var(--color-weather)',
  space: 'var(--color-satellite)',
  observation: 'var(--color-webcam)',
  system: 'var(--severity-1)'
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  return d.toTimeString().slice(0, 8)
}

const IntelFeed: Component = () => {
  let bodyRef: HTMLDivElement | undefined
  let userScrolled = false

  // Auto-scroll to bottom when new events arrive, unless user has scrolled up
  createEffect(() => {
    const events = appStore.intelEvents()
    if (!bodyRef || events.length === 0) return

    // Check if user is near the bottom
    const el = bodyRef
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60
    if (nearBottom || !userScrolled) {
      requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight
      })
    }
  })

  const handleScroll = () => {
    if (!bodyRef) return
    const el = bodyRef
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60
    userScrolled = !nearBottom
  }

  onCleanup(() => {
    userScrolled = false
  })

  return (
    <div class={styles.feed}>
      <div class={styles.header}>
        <span class={styles.pulse} />
        <span class={styles.headerText}>INTEL</span>
      </div>
      <div class={styles.body} ref={bodyRef} onScroll={handleScroll}>
        <Show
          when={appStore.intelEvents().length > 0}
          fallback={<div class={styles.empty}>AWAITING DATA...</div>}
        >
          <For each={appStore.intelEvents()}>
            {(event) => (
              <div class={`${styles.event} ${styles[event.severity]}`}>
                <span class={styles.time}>{formatTime(event.timestamp)}</span>
                <span
                  class={styles.dot}
                  style={{ background: CATEGORY_COLORS[event.category] }}
                />
                <span class={styles.message}>{event.message}</span>
              </div>
            )}
          </For>
        </Show>
      </div>
    </div>
  )
}

export default IntelFeed
