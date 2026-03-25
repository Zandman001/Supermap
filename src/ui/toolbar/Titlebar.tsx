import { type Component, createSignal, onCleanup } from 'solid-js'
import styles from './Titlebar.module.css'
import { appStore } from '../../store/app.store'

const Titlebar: Component = () => {
  const [time, setTime] = createSignal(formatUTC())

  const timer = setInterval(() => setTime(formatUTC()), 1000)
  onCleanup(() => clearInterval(timer))

  return (
    <div class={styles.titlebar}>
      <div class={styles.brand}>
        <span class={styles.logo}>Vantage</span>
        <span class={styles.version}>0.1.0</span>
      </div>

      <div class={styles.center}>
        <div class={styles.search}>
          <span class={styles.searchIcon}>&#x2315;</span>
          <input
            class={styles.searchInput}
            type="text"
            placeholder="Search flights, ships, locations..."
            spellcheck={false}
          />
          <span class={styles.shortcut}>/</span>
        </div>
      </div>

      <div class={styles.actions}>
        <span class={styles.time}>{time()}</span>
        <span class={styles.utcLabel}>UTC</span>
        <button
          class={styles.settingsBtn}
          onClick={() => appStore.toggleSettings()}
          title="Settings"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="8" cy="8" r="2.5" />
            <path d="M8 1v2M8 13v2M1 8h2M13 8h2M2.93 2.93l1.41 1.41M11.66 11.66l1.41 1.41M2.93 13.07l1.41-1.41M11.66 4.34l1.41-1.41" />
          </svg>
        </button>
      </div>
    </div>
  )
}

function formatUTC(): string {
  const now = new Date()
  return now.toISOString().slice(11, 19)
}

export default Titlebar
