/**
 * FloatingCard - Draggable popup window showing entity details.
 * Opens on entity click, can be moved freely within the app window.
 * Live-updates as entity data refreshes.
 * Aircraft cards auto-fetch model/manufacturer/registration from adsbdb.
 */

import { type Component, createSignal, createEffect, onMount, onCleanup, For, Show } from 'solid-js'
import type { TrackingEntity, EntityType, AircraftInfo } from '../../data/core/types'
import type { FloatingCardState } from '../../store/app.store'
import { appStore } from '../../store/app.store'
import styles from './FloatingCard.module.css'

/** Renderer-side cache for aircraft lookups (shared across all card instances) */
const aircraftLookupCache = new Map<string, AircraftInfo | null>()

/** Layer color lookup (matches entity-renderer.ts) */
const LAYER_COLORS: Record<string, string> = {
  flights: '#4FC3F7',
  military: '#78909C',
  ships: '#81C784',
  satellites: '#CE93D8',
  earthquakes: '#FF8A65',
  wildfires: '#FF7043',
  weather: '#4DD0E1',
  'air-quality': '#66BB6A',
  lightning: '#FFF176',
  iss: '#FFD54F',
  webcams: '#26C6DA',
  mapillary: '#00C853',
  'traffic-cams': '#F57C00'
}

/** Readable type labels */
const TYPE_LABELS: Record<EntityType, string> = {
  aircraft: 'Aircraft',
  ship: 'Vessel',
  satellite: 'Satellite',
  earthquake: 'Earthquake',
  wildfire: 'Wildfire',
  'weather-station': 'Weather',
  'air-quality': 'Air Quality',
  lightning: 'Lightning',
  camera: 'Camera',
  cable: 'Cable',
  conflict: 'Conflict',
  news: 'News',
  generic: 'Object'
}

interface DetailRow {
  key: string
  value: string
  section?: string
}

const FloatingCard: Component<{ card: FloatingCardState }> = (props) => {
  let cardRef: HTMLDivElement | undefined
  const [dragging, setDragging] = createSignal(false)
  let dragOffset = { x: 0, y: 0 }

  // Aircraft model lookup state
  const [aircraftInfo, setAircraftInfo] = createSignal<AircraftInfo | null>(null)
  const [aircraftLoading, setAircraftLoading] = createSignal(false)

  // Camera preview state
  const [imgLoaded, setImgLoaded] = createSignal(false)
  const [imgError, setImgError] = createSignal(false)

  // Fetch aircraft info when entity is an aircraft
  createEffect(() => {
    const e = props.card.entity
    if (e.type !== 'aircraft') return

    const icao24 = e.metadata?.icao24 as string | undefined
    if (!icao24) return

    // Check renderer-side cache first
    if (aircraftLookupCache.has(icao24)) {
      setAircraftInfo(aircraftLookupCache.get(icao24)!)
      return
    }

    setAircraftLoading(true)
    window.api?.lookupAircraft(icao24).then((info) => {
      aircraftLookupCache.set(icao24, info)
      setAircraftInfo(info)
    }).catch(() => {
      setAircraftInfo(null)
    }).finally(() => {
      setAircraftLoading(false)
    })
  })

  /** Resolve the best camera image URL from metadata */
  const cameraImageUrl = (): string | undefined => {
    const e = entity()
    if (e.type !== 'camera') return undefined
    const m = e.metadata ?? {}
    return (m.previewUrl ?? m.thumbnailUrl ?? m.imageUrl) as string | undefined
  }

  /** Resolve video URL (traffic cams with live feed) */
  const cameraVideoUrl = (): string | undefined => {
    const e = entity()
    if (e.type !== 'camera') return undefined
    return e.metadata?.videoUrl as string | undefined
  }

  /** Camera source label for the overlay badge */
  const cameraSourceLabel = (): string | undefined => {
    const lid = props.card.layerId
    if (lid === 'webcams') return 'WEBCAM'
    if (lid === 'mapillary') return 'MAPILLARY'
    if (lid === 'traffic-cams') return (entity().metadata?.source as string)?.toUpperCase() ?? 'TRAFFIC'
    return undefined
  }

  // Reset image state when URL changes (e.g. entity live-updates with new frame)
  createEffect(() => {
    cameraImageUrl() // track
    setImgLoaded(false)
    setImgError(false)
  })

  const onPointerDown = (e: PointerEvent) => {
    // Only drag from the header
    if (!(e.target as HTMLElement).closest(`.${styles.header}`)) return
    e.preventDefault()
    setDragging(true)
    dragOffset = {
      x: e.clientX - props.card.x,
      y: e.clientY - props.card.y
    }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging()) return
    const newX = Math.max(0, Math.min(window.innerWidth - 300, e.clientX - dragOffset.x))
    const newY = Math.max(0, Math.min(window.innerHeight - 100, e.clientY - dragOffset.y))
    appStore.updateCardPosition(props.card.entityId, newX, newY)
  }

  const onPointerUp = () => {
    setDragging(false)
  }

  const close = (e: MouseEvent) => {
    e.stopPropagation()
    appStore.closeCard(props.card.entityId)
  }

  const entity = () => props.card.entity
  const color = () => LAYER_COLORS[props.card.layerId] ?? '#FFFFFF'

  /** Build detail rows based on entity type */
  const detailRows = (): DetailRow[] => {
    const e = entity()
    const rows: DetailRow[] = []

    // Position (always)
    rows.push({ key: 'Lat', value: e.position.lat.toFixed(4) + '\u00B0' })
    rows.push({ key: 'Lon', value: e.position.lon.toFixed(4) + '\u00B0' })

    if (e.position.alt !== undefined && e.position.alt !== 0) {
      rows.push({ key: 'Alt', value: formatAltitude(e.position.alt) })
    }

    // Velocity
    if (e.velocity?.speed !== undefined) {
      rows.push({ key: 'Speed', value: formatSpeed(e.velocity.speed, e.type) })
    }
    if (e.velocity?.heading !== undefined) {
      rows.push({ key: 'Heading', value: e.velocity.heading.toFixed(1) + '\u00B0' })
    }
    if (e.velocity?.verticalRate !== undefined && e.velocity.verticalRate !== 0) {
      rows.push({ key: 'V/S', value: (e.velocity.verticalRate > 0 ? '+' : '') + e.velocity.verticalRate.toFixed(1) + ' m/s' })
    }

    // Type-specific metadata
    const m = e.metadata ?? {}

    switch (e.type) {
      case 'aircraft': {
        // Show looked-up aircraft model info first
        const info = aircraftInfo()
        if (info) {
          if (info.model) rows.push({ key: 'Model', value: info.model, section: 'Aircraft' })
          if (info.manufacturer) rows.push({ key: 'Mfr', value: info.manufacturer })
          if (info.registration) rows.push({ key: 'Reg', value: info.registration })
          if (info.owner) rows.push({ key: 'Operator', value: info.owner })
          if (info.type) rows.push({ key: 'ICAO Type', value: info.type })
        } else if (aircraftLoading()) {
          rows.push({ key: 'Model', value: 'Loading\u2026', section: 'Aircraft' })
        }
        if (m.icao24) rows.push({ key: 'ICAO24', value: String(m.icao24), section: info || aircraftLoading() ? 'IDs' : 'Details' })
        if (m.origin) rows.push({ key: 'Origin', value: String(m.origin) })
        if (m.squawk) rows.push({ key: 'Squawk', value: String(m.squawk) })
        if (m.onGround !== undefined) rows.push({ key: 'Status', value: m.onGround ? 'On Ground' : 'Airborne' })
        break
      }

      case 'satellite':
        if (m.noradId) rows.push({ key: 'NORAD', value: String(m.noradId), section: 'Orbit' })
        // ISS-specific metadata
        if (m.crewNames) rows.push({ key: 'Crew', value: String(m.crewNames), section: 'ISS' })
        if (m.crewCount !== undefined) rows.push({ key: 'Crew Count', value: String(m.crewCount) })
        if (m.orbitAltKm !== undefined) rows.push({ key: 'Altitude', value: `${Number(m.orbitAltKm).toFixed(1)} km` })
        if (m.liveFeedUrl) rows.push({ key: 'Live Feed', value: 'YouTube Live' })
        break

      case 'ship':
        if (m.mmsi) rows.push({ key: 'MMSI', value: String(m.mmsi), section: 'Vessel' })
        if (m.imo) rows.push({ key: 'IMO', value: String(m.imo) })
        if (m.shipType) rows.push({ key: 'Type', value: String(m.shipType) })
        if (m.destination) rows.push({ key: 'Dest', value: String(m.destination) })
        if (m.flag) rows.push({ key: 'Flag', value: String(m.flag) })
        break

      case 'earthquake':
        if (m.magnitude !== undefined) rows.push({ key: 'Mag', value: String(m.magnitude), section: 'Seismic' })
        if (m.depth !== undefined) rows.push({ key: 'Depth', value: Number(m.depth).toFixed(1) + ' km' })
        if (m.place) rows.push({ key: 'Place', value: String(m.place) })
        if (m.tsunami !== undefined) rows.push({ key: 'Tsunami', value: m.tsunami ? 'Yes' : 'No' })
        break

      case 'wildfire':
        if (m.frp !== undefined) rows.push({ key: 'FRP', value: Number(m.frp).toFixed(1) + ' MW', section: 'Fire' })
        if (m.confidence) rows.push({ key: 'Conf', value: String(m.confidence) })
        if (m.satellite) rows.push({ key: 'Source', value: String(m.satellite) })
        if (m.daynight) rows.push({ key: 'Time', value: m.daynight === 'D' ? 'Day' : 'Night' })
        break

      case 'air-quality':
        if (m.aqi !== undefined) rows.push({ key: 'AQI', value: String(m.aqi), section: 'Quality' })
        if (m.level) rows.push({ key: 'Level', value: String(m.level) })
        if (m.dominantPol) rows.push({ key: 'Pollutant', value: String(m.dominantPol) })
        break

      case 'lightning':
        if (m.sig !== undefined) rows.push({ key: 'Signal', value: JSON.stringify(m.sig), section: 'Strike' })
        break

      case 'camera':
        // Webcam / Mapillary / Traffic cam metadata
        if (m.city || m.country) {
          const loc = [m.city, m.country].filter(Boolean).join(', ')
          rows.push({ key: 'Location', value: loc, section: 'Details' })
        }
        if (m.source) rows.push({ key: 'Source', value: String(m.source) })
        // Mapillary-specific
        if (m.capturedAt) {
          rows.push({ key: 'Captured', value: formatTimestamp(Number(m.capturedAt)), section: 'Image' })
        }
        if (m.isPano !== undefined) rows.push({ key: 'Panorama', value: m.isPano ? 'Yes' : 'No' })
        if (m.compassAngle !== undefined) rows.push({ key: 'Facing', value: `${Number(m.compassAngle).toFixed(0)}\u00B0` })
        if (m.creator) rows.push({ key: 'By', value: String(m.creator) })
        // Traffic cam timestamp
        if (m.photoTime) rows.push({ key: 'Frame', value: formatTimestamp(Number(m.photoTime)) })
        break
    }

    // Timestamp
    if (e.timestamp) {
      rows.push({ key: 'Updated', value: formatTimestamp(e.timestamp), section: 'Time' })
    }

    return rows
  }

  return (
    <div
      ref={cardRef}
      class={styles.card}
      style={{ left: `${props.card.x}px`, top: `${props.card.y}px` }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      <div class={styles.header}>
        <div class={styles.layerDot} style={{ background: color() }} />
        <div class={styles.headerInfo}>
          <span class={styles.entityName}>{entity().label}</span>
          <Show when={entity().sublabel}>
            <span class={styles.entitySublabel}>{entity().sublabel}</span>
          </Show>
        </div>
        <span class={styles.typeTag}>{TYPE_LABELS[entity().type] ?? entity().type}</span>
        <button type="button" class={styles.closeBtn} onClick={close} title="Close">&times;</button>
      </div>

      {/* Camera live preview */}
      <Show when={entity().type === 'camera' && (cameraImageUrl() || cameraVideoUrl())}>
        <div class={styles.cameraPreview}>
          <Show when={cameraSourceLabel()}>
            <span class={styles.cameraSource}>{cameraSourceLabel()}</span>
          </Show>

          {/* Loading state (visible until image loads or errors) */}
          <Show when={!imgLoaded() && !imgError()}>
            <div class={styles.cameraLoading}>
              <div class={styles.cameraLoadingDot} />
            </div>
          </Show>

          {/* Error state */}
          <Show when={imgError()}>
            <div class={styles.cameraError}>
              <span class={styles.cameraErrorIcon}>{'///'}</span>
              <span class={styles.cameraErrorText}>No Signal</span>
            </div>
          </Show>

          {/* Video player (traffic cams with video feed) */}
          <Show when={cameraVideoUrl() && !imgError()}>
            <video
              class={styles.cameraVideo}
              src={cameraVideoUrl()}
              poster={cameraImageUrl()}
              autoplay
              loop
              muted
              playsinline
              onCanPlay={() => setImgLoaded(true)}
              onError={() => setImgError(true)}
              style={{ display: imgLoaded() ? 'block' : 'none' }}
            />
          </Show>

          {/* Static image (when no video available) */}
          <Show when={cameraImageUrl() && !cameraVideoUrl() && !imgError()}>
            <img
              class={styles.cameraImage}
              src={cameraImageUrl()}
              alt={entity().label}
              onLoad={() => setImgLoaded(true)}
              onError={() => setImgError(true)}
              style={{ display: imgLoaded() ? 'block' : 'none' }}
            />
          </Show>

          {/* Fullscreen expand button */}
          <button
            type="button"
            class={styles.cameraExpand}
            title="Open fullscreen viewer"
            onClick={(e) => {
              e.stopPropagation()
              appStore.openFullscreenCamera(entity(), props.card.layerId)
            }}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5">
              <title>Expand</title>
              <polyline points="9,1 13,1 13,5" />
              <polyline points="5,13 1,13 1,9" />
              <line x1="13" y1="1" x2="8.5" y2="5.5" />
              <line x1="1" y1="13" x2="5.5" y2="8.5" />
            </svg>
          </button>
        </div>

        {/* Camera action links */}
        <Show when={entity().metadata?.viewerUrl || entity().metadata?.timelapseUrl}>
          <div class={styles.cameraActions}>
            <Show when={entity().metadata?.viewerUrl}>
              <a
                class={styles.cameraAction}
                href={String(entity().metadata?.viewerUrl ?? '')}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open Viewer
              </a>
            </Show>
            <Show when={entity().metadata?.timelapseUrl}>
              <a
                class={styles.cameraAction}
                href={String(entity().metadata?.timelapseUrl ?? '')}
                target="_blank"
                rel="noopener noreferrer"
              >
                Timelapse
              </a>
            </Show>
          </div>
        </Show>
      </Show>

      <div class={styles.body}>
        <For each={detailRows()}>
          {(row) => (
            <>
              <Show when={row.section}>
                <div class={styles.sectionLabel}>{row.section}</div>
              </Show>
              <div class={styles.row}>
                <span class={styles.rowKey}>{row.key}</span>
                <span class={styles.rowValue}>{row.value}</span>
              </div>
            </>
          )}
        </For>
      </div>
    </div>
  )
}

export default FloatingCard

// ── Formatting helpers ──

function formatAltitude(meters: number): string {
  if (meters > 100_000) return (meters / 1000).toFixed(0) + ' km'
  if (meters > 1000) return (meters / 1000).toFixed(1) + ' km'
  return meters.toFixed(0) + ' m'
}

function formatSpeed(ms: number, type: EntityType): string {
  // Knots for ships, km/h for aircraft, km/s for satellites
  switch (type) {
    case 'ship':
      return (ms * 1.94384).toFixed(1) + ' kn'
    case 'satellite':
      return (ms / 1000).toFixed(2) + ' km/s'
    case 'aircraft':
      return (ms * 3.6).toFixed(0) + ' km/h'
    default:
      return (ms * 3.6).toFixed(1) + ' km/h'
  }
}

function formatTimestamp(ms: number): string {
  const d = new Date(ms)
  return d.toISOString().replace('T', ' ').substring(0, 19) + 'Z'
}
