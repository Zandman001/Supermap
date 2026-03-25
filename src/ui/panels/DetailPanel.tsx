import { type Component, Show } from 'solid-js'
import { appStore } from '../../store/app.store'
import styles from './DetailPanel.module.css'

interface Props {
  collapsed: boolean
  onToggle: () => void
}

const DetailPanel: Component<Props> = (props) => {
  const flightCount = () => {
    const c = appStore.getEntityCount('flights')
    return c > 0 ? c.toLocaleString() : '--'
  }
  const shipCount = () => {
    const c = appStore.getEntityCount('ships')
    return c > 0 ? c.toLocaleString() : '--'
  }
  const satCount = () => {
    const c = appStore.getEntityCount('satellites')
    return c > 0 ? c.toLocaleString() : '--'
  }

  return (
    <Show when={!props.collapsed}>
      <div class={`${styles.panel} ${props.collapsed ? styles.collapsed : ''}`}>
        <div class={styles.header}>
          <span class={styles.title}>Detail</span>
          <button class={styles.closeBtn} onClick={props.onToggle}>
            &#x2715;
          </button>
        </div>

        <div class={styles.content}>
          <Show when={!appStore.selectedEntityId()} fallback={
            <div class={styles.entityDetail}>
              {/* Entity detail view will be implemented in Phase 2 */}
              <div class={styles.emptyText}>Entity: {appStore.selectedEntityId()}</div>
            </div>
          }>
            <div class={styles.empty}>
              <div class={styles.emptyIcon}>&#x2316;</div>
              <div class={styles.emptyText}>
                Select an entity on the globe to view details
              </div>
              <div class={styles.emptyHint}>double-click to pin</div>
            </div>
          </Show>
        </div>

        <div class={styles.stats}>
          <div class={styles.statsTitle}>Active Sources</div>
          <div class={styles.statRow}>
            <span class={styles.statLabel}>
              <span class={styles.statDot} style={{ background: 'var(--color-flight)' }} />
              Flights
            </span>
            <span class={styles.statValue}>{flightCount()}</span>
          </div>
          <div class={styles.statRow}>
            <span class={styles.statLabel}>
              <span class={styles.statDot} style={{ background: 'var(--color-ship)' }} />
              Ships
            </span>
            <span class={styles.statValue}>{shipCount()}</span>
          </div>
          <div class={styles.statRow}>
            <span class={styles.statLabel}>
              <span class={styles.statDot} style={{ background: 'var(--color-satellite)' }} />
              Satellites
            </span>
            <span class={styles.statValue}>{satCount()}</span>
          </div>
        </div>
      </div>
    </Show>
  )
}

export default DetailPanel
