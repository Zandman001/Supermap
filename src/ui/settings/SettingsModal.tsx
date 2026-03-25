import { type Component, createSignal, Show } from 'solid-js'
import styles from './SettingsModal.module.css'
import { appStore } from '../../store/app.store'
import { applyIonToken, hasActiveIonToken } from '../../globe/viewer'

type TokenStatus = 'none' | 'checking' | 'ok' | 'error'

const SettingsModal: Component = () => {
  const [ionToken, setIonToken] = createSignal(
    (appStore.getSetting<string>('cesium.ionToken')) ?? ''
  )
  const [tokenStatus, setTokenStatus] = createSignal<TokenStatus>(
    hasActiveIonToken() ? 'ok' : 'none'
  )
  const [statusMessage, setStatusMessage] = createSignal('')

  // Datalastic API key state
  const [datalasticKey, setDatalasticKey] = createSignal(
    (appStore.getSetting<string>('datalastic.apiKey')) ?? ''
  )
  const [datalasticStatus, setDatalasticStatus] = createSignal<TokenStatus>(
    appStore.getSetting<string>('datalastic.apiKey') ? 'ok' : 'none'
  )
  const [datalasticMessage, setDatalasticMessage] = createSignal('')

  // WAQI API key state
  const [waqiKey, setWaqiKey] = createSignal(
    (appStore.getSetting<string>('waqi.apiKey')) ?? ''
  )
  const [waqiStatus, setWaqiStatus] = createSignal<TokenStatus>(
    appStore.getSetting<string>('waqi.apiKey') ? 'ok' : 'none'
  )
  const [waqiMessage, setWaqiMessage] = createSignal('')

  // Windy Webcams API key state
  const [windyKey, setWindyKey] = createSignal(
    (appStore.getSetting<string>('windy.apiKey')) ?? ''
  )
  const [windyStatus, setWindyStatus] = createSignal<TokenStatus>(
    appStore.getSetting<string>('windy.apiKey') ? 'ok' : 'none'
  )
  const [windyMessage, setWindyMessage] = createSignal('')

  // Mapillary token state
  const [mapillaryToken, setMapillaryToken] = createSignal(
    (appStore.getSetting<string>('mapillary.token')) ?? ''
  )
  const [mapillaryStatus, setMapillaryStatus] = createSignal<TokenStatus>(
    appStore.getSetting<string>('mapillary.token') ? 'ok' : 'none'
  )
  const [mapillaryMessage, setMapillaryMessage] = createSignal('')

  // Trafikverket API key state
  const [trafikverketKey, setTrafikverketKey] = createSignal(
    (appStore.getSetting<string>('trafikverket.apiKey')) ?? ''
  )
  const [trafikverketStatus, setTrafikverketStatus] = createSignal<TokenStatus>(
    appStore.getSetting<string>('trafikverket.apiKey') ? 'ok' : 'none'
  )
  const [trafikverketMessage, setTrafikverketMessage] = createSignal('')

  const close = () => appStore.setSettingsOpen(false)

  const handleBackdropClick = (e: MouseEvent) => {
    if (e.target === e.currentTarget) close()
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close()
  }

  const handleApplyToken = async () => {
    const token = ionToken().trim()
    if (!token) {
      setTokenStatus('error')
      setStatusMessage('Token cannot be empty')
      return
    }

    setTokenStatus('checking')
    setStatusMessage('Validating token...')

    try {
      // Save to persistent settings first
      await window.api?.setSetting('cesium.ionToken', token)

      // Update app store
      appStore.setSettings(prev => ({ ...prev, 'cesium.ionToken': token }))

      // Try applying to the viewer
      const success = await applyIonToken(token)

      if (success) {
        setTokenStatus('ok')
        setStatusMessage('Token applied - terrain and imagery loaded')
      } else {
        setTokenStatus('error')
        setStatusMessage('Token saved but could not load Ion resources')
      }
    } catch (err) {
      setTokenStatus('error')
      setStatusMessage('Failed to apply token')
      console.error('Token apply error:', err)
    }
  }

  const handleTokenKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleApplyToken()
    }
  }

  const handleApplyDatalastic = async () => {
    const key = datalasticKey().trim()
    if (!key) {
      setDatalasticStatus('error')
      setDatalasticMessage('API key cannot be empty')
      return
    }

    setDatalasticStatus('checking')
    setDatalasticMessage('Saving key...')

    try {
      // Save to persistent settings
      await window.api?.setSetting('datalastic.apiKey', key)

      // Update app store
      appStore.setSettings(prev => ({ ...prev, 'datalastic.apiKey': key }))

      setDatalasticStatus('ok')
      setDatalasticMessage('API key saved. Enable the Ships layer to start tracking.')
    } catch (err) {
      setDatalasticStatus('error')
      setDatalasticMessage('Failed to save API key')
      console.error('Datalastic key save error:', err)
    }
  }

  const handleDatalasticKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleApplyDatalastic()
    }
  }

  const handleApplyWaqi = async () => {
    const key = waqiKey().trim()
    if (!key) {
      setWaqiStatus('error')
      setWaqiMessage('API key cannot be empty')
      return
    }

    setWaqiStatus('checking')
    setWaqiMessage('Saving key...')

    try {
      await window.api?.setSetting('waqi.apiKey', key)
      appStore.setSettings(prev => ({ ...prev, 'waqi.apiKey': key }))

      setWaqiStatus('ok')
      setWaqiMessage('API key saved. Enable Air Quality layer to see AQI stations.')
    } catch (err) {
      setWaqiStatus('error')
      setWaqiMessage('Failed to save API key')
      console.error('WAQI key save error:', err)
    }
  }

  const handleWaqiKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleApplyWaqi()
    }
  }

  const handleApplyWindy = async () => {
    const key = windyKey().trim()
    if (!key) {
      setWindyStatus('error')
      setWindyMessage('API key cannot be empty')
      return
    }

    setWindyStatus('checking')
    setWindyMessage('Saving key...')

    try {
      await window.api?.setSetting('windy.apiKey', key)
      appStore.setSettings(prev => ({ ...prev, 'windy.apiKey': key }))

      setWindyStatus('ok')
      setWindyMessage('API key saved. Enable the Webcams layer to see live cameras.')
    } catch (err) {
      setWindyStatus('error')
      setWindyMessage('Failed to save API key')
      console.error('Windy key save error:', err)
    }
  }

  const handleWindyKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleApplyWindy()
    }
  }

  const handleApplyMapillary = async () => {
    const token = mapillaryToken().trim()
    if (!token) {
      setMapillaryStatus('error')
      setMapillaryMessage('Token cannot be empty')
      return
    }

    setMapillaryStatus('checking')
    setMapillaryMessage('Saving token...')

    try {
      await window.api?.setSetting('mapillary.token', token)
      appStore.setSettings(prev => ({ ...prev, 'mapillary.token': token }))

      setMapillaryStatus('ok')
      setMapillaryMessage('Token saved. Enable Street Imagery layer to see photos.')
    } catch (err) {
      setMapillaryStatus('error')
      setMapillaryMessage('Failed to save token')
      console.error('Mapillary token save error:', err)
    }
  }

  const handleMapillaryKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleApplyMapillary()
    }
  }

  const handleApplyTrafikverket = async () => {
    const key = trafikverketKey().trim()
    if (!key) {
      setTrafikverketStatus('error')
      setTrafikverketMessage('API key cannot be empty')
      return
    }

    setTrafikverketStatus('checking')
    setTrafikverketMessage('Saving key...')

    try {
      await window.api?.setSetting('trafikverket.apiKey', key)
      appStore.setSettings(prev => ({ ...prev, 'trafikverket.apiKey': key }))

      setTrafikverketStatus('ok')
      setTrafikverketMessage('API key saved. Enable Traffic Cameras to see Swedish cameras.')
    } catch (err) {
      setTrafikverketStatus('error')
      setTrafikverketMessage('Failed to save API key')
      console.error('Trafikverket key save error:', err)
    }
  }

  const handleTrafikverketKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleApplyTrafikverket()
    }
  }

  return (
    <div
      class={styles.backdrop}
      onClick={handleBackdropClick}
      onKeyDown={handleKeyDown}
      tabIndex={-1}
      ref={(el) => el.focus()}
    >
      <div class={styles.modal}>
        <div class={styles.header}>
          <span class={styles.title}>Settings</span>
          <button class={styles.closeBtn} onClick={close} title="Close (Esc)">
            &times;
          </button>
        </div>

        <div class={styles.body}>
          {/* ---- API Keys ---- */}
          <div class={styles.section}>
            <span class={styles.sectionTitle}>API Keys</span>
            <p class={styles.sectionDesc}>
              API keys unlock terrain, satellite imagery, and other data sources.
              Keys are stored locally and never sent anywhere except the respective services.
            </p>
          </div>

          <div class={styles.field}>
            <label class={styles.label}>Cesium Ion Access Token</label>
            <div class={styles.inputRow}>
              <input
                class={styles.input}
                type="text"
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                value={ionToken()}
                onInput={(e) => setIonToken(e.currentTarget.value)}
                onKeyDown={handleTokenKeyDown}
                spellcheck={false}
                autocomplete="off"
              />
              <button
                class={`${styles.applyBtn} ${tokenStatus() === 'ok' ? styles.success : ''} ${tokenStatus() === 'error' ? styles.error : ''}`}
                onClick={handleApplyToken}
                disabled={tokenStatus() === 'checking'}
              >
                {tokenStatus() === 'checking' ? '...' : 'Apply'}
              </button>
            </div>
            <Show when={statusMessage()}>
              <span class={`${styles.statusText} ${
                tokenStatus() === 'ok' ? styles.statusOk :
                tokenStatus() === 'error' ? styles.statusErr :
                styles.statusNone
              }`}>
                {statusMessage()}
              </span>
            </Show>
            <p class={styles.hint}>
              Get a free token at{' '}
              <a href="https://ion.cesium.com/tokens" target="_blank" rel="noopener">
                ion.cesium.com/tokens
              </a>
              {' '} - enables world terrain, satellite imagery, and 3D buildings.
            </p>
          </div>

          <hr class={styles.divider} />

          {/* ---- Data Sources ---- */}
          <div class={styles.section}>
            <span class={styles.sectionTitle}>Data Sources</span>
          </div>

          <div class={styles.field}>
            <label class={styles.label}>Datalastic API Key (Ship Tracking)</label>
            <div class={styles.inputRow}>
              <input
                class={styles.input}
                type="text"
                placeholder="your-datalastic-api-key..."
                value={datalasticKey()}
                onInput={(e) => setDatalasticKey(e.currentTarget.value)}
                onKeyDown={handleDatalasticKeyDown}
                spellcheck={false}
                autocomplete="off"
              />
              <button
                class={`${styles.applyBtn} ${datalasticStatus() === 'ok' ? styles.success : ''} ${datalasticStatus() === 'error' ? styles.error : ''}`}
                onClick={handleApplyDatalastic}
                disabled={datalasticStatus() === 'checking'}
              >
                {datalasticStatus() === 'checking' ? '...' : 'Apply'}
              </button>
            </div>
            <Show when={datalasticMessage()}>
              <span class={`${styles.statusText} ${
                datalasticStatus() === 'ok' ? styles.statusOk :
                datalasticStatus() === 'error' ? styles.statusErr :
                styles.statusNone
              }`}>
                {datalasticMessage()}
              </span>
            </Show>
            <p class={styles.hint}>
              Get a free key at{' '}
              <a href="https://datalastic.com/pricing/" target="_blank" rel="noopener">
                datalastic.com
              </a>
              {' '} - enables live AIS vessel tracking (20k credits/mo on free tier).
            </p>
          </div>

          <div class={styles.field}>
            <label class={styles.label}>WAQI API Token (Air Quality)</label>
            <div class={styles.inputRow}>
              <input
                class={styles.input}
                type="text"
                placeholder="your-waqi-token... (optional, 'demo' used as fallback)"
                value={waqiKey()}
                onInput={(e) => setWaqiKey(e.currentTarget.value)}
                onKeyDown={handleWaqiKeyDown}
                spellcheck={false}
                autocomplete="off"
              />
              <button
                class={`${styles.applyBtn} ${waqiStatus() === 'ok' ? styles.success : ''} ${waqiStatus() === 'error' ? styles.error : ''}`}
                onClick={handleApplyWaqi}
                disabled={waqiStatus() === 'checking'}
              >
                {waqiStatus() === 'checking' ? '...' : 'Apply'}
              </button>
            </div>
            <Show when={waqiMessage()}>
              <span class={`${styles.statusText} ${
                waqiStatus() === 'ok' ? styles.statusOk :
                waqiStatus() === 'error' ? styles.statusErr :
                styles.statusNone
              }`}>
                {waqiMessage()}
              </span>
            </Show>
            <p class={styles.hint}>
              Get a free token at{' '}
              <a href="https://aqicn.org/data-platform/token/" target="_blank" rel="noopener">
                aqicn.org
              </a>
              {' '} - AQI monitoring stations. Works without a key using demo token, but rate-limited.
            </p>
          </div>

          <div class={styles.field}>
            <label class={styles.label}>Windy Webcams API Key</label>
            <div class={styles.inputRow}>
              <input
                class={styles.input}
                type="text"
                placeholder="your-windy-api-key..."
                value={windyKey()}
                onInput={(e) => setWindyKey(e.currentTarget.value)}
                onKeyDown={handleWindyKeyDown}
                spellcheck={false}
                autocomplete="off"
              />
              <button
                class={`${styles.applyBtn} ${windyStatus() === 'ok' ? styles.success : ''} ${windyStatus() === 'error' ? styles.error : ''}`}
                onClick={handleApplyWindy}
                disabled={windyStatus() === 'checking'}
              >
                {windyStatus() === 'checking' ? '...' : 'Apply'}
              </button>
            </div>
            <Show when={windyMessage()}>
              <span class={`${styles.statusText} ${
                windyStatus() === 'ok' ? styles.statusOk :
                windyStatus() === 'error' ? styles.statusErr :
                styles.statusNone
              }`}>
                {windyMessage()}
              </span>
            </Show>
            <p class={styles.hint}>
              Get a free key at{' '}
              <a href="https://api.windy.com/keys" target="_blank" rel="noopener">
                api.windy.com/keys
              </a>
              {' '} - enables live webcam snapshots on the globe.
            </p>
          </div>

          <div class={styles.field}>
            <label class={styles.label}>Mapillary Client Token (Street Imagery)</label>
            <div class={styles.inputRow}>
              <input
                class={styles.input}
                type="text"
                placeholder="MLY|..."
                value={mapillaryToken()}
                onInput={(e) => setMapillaryToken(e.currentTarget.value)}
                onKeyDown={handleMapillaryKeyDown}
                spellcheck={false}
                autocomplete="off"
              />
              <button
                class={`${styles.applyBtn} ${mapillaryStatus() === 'ok' ? styles.success : ''} ${mapillaryStatus() === 'error' ? styles.error : ''}`}
                onClick={handleApplyMapillary}
                disabled={mapillaryStatus() === 'checking'}
              >
                {mapillaryStatus() === 'checking' ? '...' : 'Apply'}
              </button>
            </div>
            <Show when={mapillaryMessage()}>
              <span class={`${styles.statusText} ${
                mapillaryStatus() === 'ok' ? styles.statusOk :
                mapillaryStatus() === 'error' ? styles.statusErr :
                styles.statusNone
              }`}>
                {mapillaryMessage()}
              </span>
            </Show>
            <p class={styles.hint}>
              Get a free token at{' '}
              <a href="https://www.mapillary.com/dashboard/developers" target="_blank" rel="noopener">
                mapillary.com/dashboard/developers
              </a>
              {' '} - street-level imagery (CC-BY-SA). Create an app to get a client token.
            </p>
          </div>

          <div class={styles.field}>
            <label class={styles.label}>Trafikverket API Key (Swedish Traffic Cameras)</label>
            <div class={styles.inputRow}>
              <input
                class={styles.input}
                type="text"
                placeholder="your-trafikverket-api-key..."
                value={trafikverketKey()}
                onInput={(e) => setTrafikverketKey(e.currentTarget.value)}
                onKeyDown={handleTrafikverketKeyDown}
                spellcheck={false}
                autocomplete="off"
              />
              <button
                class={`${styles.applyBtn} ${trafikverketStatus() === 'ok' ? styles.success : ''} ${trafikverketStatus() === 'error' ? styles.error : ''}`}
                onClick={handleApplyTrafikverket}
                disabled={trafikverketStatus() === 'checking'}
              >
                {trafikverketStatus() === 'checking' ? '...' : 'Apply'}
              </button>
            </div>
            <Show when={trafikverketMessage()}>
              <span class={`${styles.statusText} ${
                trafikverketStatus() === 'ok' ? styles.statusOk :
                trafikverketStatus() === 'error' ? styles.statusErr :
                styles.statusNone
              }`}>
                {trafikverketMessage()}
              </span>
            </Show>
            <p class={styles.hint}>
              Get a free key at{' '}
              <a href="https://api.trafikinfo.trafikverket.se/" target="_blank" rel="noopener">
                trafikinfo.trafikverket.se
              </a>
              {' '} - adds ~700 Swedish traffic cameras. London TfL cameras work without a key.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

export default SettingsModal
