/**
 * StatusBar - Live Statistics Strip
 * Shows camera coords, tracking stats, sensor count, and live/history indicator.
 */

import { type Component, For, Show } from 'solid-js'
import { appStore } from '../../store/app.store'
import styles from './StatusBar.module.css'

interface StatDef {
  label: string
  color: string
  layerIds: string[]
}

const STAT_DEFS: StatDef[] = [
  { label: 'ACT', color: 'var(--color-flight)', layerIds: ['flights', 'military'] },
  { label: 'VES', color: 'var(--color-ship)', layerIds: ['ships'] },
  { label: 'SAT', color: 'var(--color-satellite)', layerIds: ['satellites', 'iss'] },
  { label: 'SEI', color: 'var(--color-earthquake)', layerIds: ['earthquakes'] },
  { label: 'FIR', color: 'var(--color-fire)', layerIds: ['wildfires'] },
  { label: 'LTG', color: 'var(--color-lightning)', layerIds: ['lightning'] },
  { label: 'AQI', color: 'var(--color-air-quality)', layerIds: ['air-quality'] },
  { label: 'CAM', color: 'var(--color-webcam)', layerIds: ['webcams', 'mapillary', 'traffic-cams'] }
]

const StatusBar: Component = () => {
  const sensorCount = () => appStore.activeSourceCount()

  const statValues = () => {
    const counts = appStore.entityCounts()
    return STAT_DEFS.map(def => ({
      ...def,
      value: def.layerIds.reduce((sum, id) => sum + (counts[id] ?? 0), 0)
    })).filter(s => s.value > 0)
  }

  const totalTracked = () => {
    const counts = appStore.entityCounts()
    return Object.values(counts).reduce((a, b) => a + b, 0)
  }

  return (
    <div class={styles.statusbar}>
      {/* Left: Camera coords + altitude */}
      <div class={styles.left}>
        <span class={styles.coord}>
          {Math.abs(appStore.cameraCoords().lat).toFixed(4)}&deg;
          {appStore.cameraCoords().lat >= 0 ? 'N' : 'S'}{' '}
          {Math.abs(appStore.cameraCoords().lon).toFixed(4)}&deg;
          {appStore.cameraCoords().lon >= 0 ? 'E' : 'W'}
        </span>
        <span class={styles.sep} />
        <span class={styles.altitude}>ALT {appStore.cameraAltitude()}</span>
      </div>

      {/* Center: Tracking stats */}
      <div class={styles.center}>
        <span class={styles.trackingLabel}>TRACKING</span>
        <span class={styles.trackingTotal}>{totalTracked()}</span>
        <For each={statValues()}>
          {(stat) => (
            <div class={styles.statItem}>
              <span class={styles.statDot} style={{ background: stat.color }} />
              <span class={styles.statLabel}>{stat.label}</span>
              <span class={styles.statValue}>{stat.value}</span>
            </div>
          )}
        </For>
      </div>

      {/* Right: Sensor count + live indicator */}
      <div class={styles.right}>
        <span class={`${styles.sensorDot} ${sensorCount() > 0 ? styles.active : ''}`} />
        <span class={styles.sensorText}>{sensorCount()} SENSORS</span>
        <span class={styles.sep} />
        <Show
          when={appStore.isLive()}
          fallback={<span class={styles.historyIndicator}>HISTORY</span>}
        >
          <span class={`${styles.liveIndicator} ${styles.liveActive}`}>LIVE</span>
        </Show>
      </div>
    </div>
  )
}

export default StatusBar
