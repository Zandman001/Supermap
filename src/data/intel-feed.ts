/**
 * Intel Feed - Event generation engine for the Global Intelligence Feed.
 *
 * Processes entity updates from each layer and emits spy-style events
 * into the appStore intel feed.
 */

import { appStore, type IntelEvent } from '../store/app.store'
import type { TrackingEntity } from './core/types'

// ── Sensor display names ──

export const SENSOR_NAMES: Record<string, string> = {
  flights: 'CIVILIAN AVIATION',
  military: 'MILITARY AVIATION',
  ships: 'MARITIME AIS',
  satellites: 'ORBITAL TRACKING',
  earthquakes: 'SEISMIC ACTIVITY',
  weather: 'WEATHER RADAR',
  wildfires: 'FIRE DETECTION',
  lightning: 'LIGHTNING NETWORK',
  'air-quality': 'AIR QUALITY INDEX',
  iss: 'ISS TRACKING',
  webcams: 'WEBCAM NETWORK',
  mapillary: 'STREET IMAGERY',
  'traffic-cams': 'TRAFFIC CAMERAS'
}

// ── Category mapping ──

const LAYER_CATEGORY: Record<string, IntelEvent['category']> = {
  flights: 'aviation',
  military: 'military',
  ships: 'maritime',
  satellites: 'space',
  earthquakes: 'seismic',
  weather: 'environmental',
  wildfires: 'environmental',
  lightning: 'environmental',
  'air-quality': 'environmental',
  iss: 'space',
  webcams: 'observation',
  mapillary: 'observation',
  'traffic-cams': 'observation'
}

// ── Cooldown management ──

const cooldowns = new Map<string, number>()
const DEFAULT_COOLDOWN = 30_000    // 30s
const ISS_COOLDOWN = 300_000       // 5min
const SUMMARY_COOLDOWN = 60_000    // 60s for count summaries

function shouldEmit(key: string, cooldownMs: number = DEFAULT_COOLDOWN): boolean {
  const now = Date.now()
  const last = cooldowns.get(key) ?? 0
  if (now - last < cooldownMs) return false
  cooldowns.set(key, now)
  return true
}

// ── Previous state snapshots ──

const prevSnapshots = new Map<string, Set<string>>()

// ── Unique ID ──

let eventCounter = 0
function nextId(): string {
  return `intel-${++eventCounter}-${Date.now()}`
}

// ── Push helper ──

function push(
  category: IntelEvent['category'],
  severity: IntelEvent['severity'],
  message: string,
  layerId?: string,
  entityId?: string
): void {
  appStore.pushIntelEvent({
    id: nextId(),
    timestamp: Date.now(),
    category,
    severity,
    message,
    layerId,
    entityId
  })
}

// ── Process entity updates per layer ──

export function processEntityUpdate(layerId: string, entities: TrackingEntity[]): void {
  const currentIds = new Set(entities.map(e => e.id))
  const prevIds = prevSnapshots.get(layerId) ?? new Set()
  const category = LAYER_CATEGORY[layerId] ?? 'system'

  switch (layerId) {
    case 'earthquakes':
      processEarthquakes(entities, prevIds, category)
      break

    case 'military':
      processMilitary(entities, prevIds, category)
      break

    case 'flights':
      processFlightsSummary(entities, category)
      break

    case 'satellites':
      processSatellitesSummary(entities, category)
      break

    case 'ships':
      processShips(entities, prevIds, category)
      break

    case 'wildfires':
      processWildfires(entities, category)
      break

    case 'lightning':
      processLightning(entities, category)
      break

    case 'air-quality':
      processAirQuality(entities, category)
      break

    case 'iss':
      processISS(entities, category)
      break

    case 'webcams':
    case 'mapillary':
    case 'traffic-cams':
      processObservation(layerId, entities, category)
      break
  }

  // Update snapshot
  prevSnapshots.set(layerId, currentIds)
}

// ── Earthquakes: individual events, magnitude -> severity ──

function processEarthquakes(
  entities: TrackingEntity[],
  prevIds: Set<string>,
  category: IntelEvent['category']
): void {
  for (const e of entities) {
    if (prevIds.has(e.id)) continue

    const mag = e.metadata?.magnitude as number | undefined
    const place = e.metadata?.place as string | undefined ?? e.label ?? 'Unknown'

    if (mag == null) continue

    let severity: IntelEvent['severity'] = 'info'
    if (mag >= 7) severity = 'critical'
    else if (mag >= 5) severity = 'alert'
    else if (mag >= 3) severity = 'watch'

    const key = `eq-${e.id}`
    if (shouldEmit(key, 0)) {
      push(
        category,
        severity,
        `M${mag.toFixed(1)} EARTHQUAKE DETECTED — ${place}`,
        'earthquakes',
        e.id
      )
    }
  }
}

// ── Military: individual callsign detection, capped ──

function processMilitary(
  entities: TrackingEntity[],
  prevIds: Set<string>,
  category: IntelEvent['category']
): void {
  let newCount = 0
  const MAX_INDIVIDUAL = 3

  for (const e of entities) {
    if (prevIds.has(e.id)) continue
    newCount++

    if (newCount <= MAX_INDIVIDUAL) {
      const callsign = e.label ?? e.id
      const key = `mil-${e.id}`
      if (shouldEmit(key, 0)) {
        push(category, 'watch', `MILITARY AIRCRAFT DETECTED — ${callsign}`, 'military', e.id)
      }
    }
  }

  if (newCount > MAX_INDIVIDUAL) {
    const key = 'mil-batch'
    if (shouldEmit(key, DEFAULT_COOLDOWN)) {
      push(category, 'info', `${newCount} NEW MILITARY CONTACTS ACQUIRED`)
    }
  }
}

// ── Flights: summary only ──

function processFlightsSummary(
  entities: TrackingEntity[],
  category: IntelEvent['category']
): void {
  if (entities.length === 0) return
  const key = 'flights-summary'
  if (shouldEmit(key, SUMMARY_COOLDOWN)) {
    push(category, 'info', `TRACKING ${entities.length} AIRCRAFT IN VIEW`, 'flights')
  }
}

// ── Satellites: summary only ──

function processSatellitesSummary(
  entities: TrackingEntity[],
  category: IntelEvent['category']
): void {
  if (entities.length === 0) return
  const key = 'sat-summary'
  if (shouldEmit(key, SUMMARY_COOLDOWN)) {
    push(category, 'info', `TRACKING ${entities.length} ORBITAL OBJECTS`, 'satellites')
  }
}

// ── Ships: new acquisitions ──

function processShips(
  entities: TrackingEntity[],
  prevIds: Set<string>,
  category: IntelEvent['category']
): void {
  const newEntities = entities.filter(e => !prevIds.has(e.id))
  if (newEntities.length === 0) return

  const key = 'ships-new'
  if (shouldEmit(key, DEFAULT_COOLDOWN)) {
    if (newEntities.length <= 3) {
      for (const e of newEntities) {
        const name = e.label ?? e.id
        push(category, 'info', `VESSEL ACQUIRED — ${name}`, 'ships', e.id)
      }
    } else {
      push(category, 'info', `${newEntities.length} NEW VESSELS ACQUIRED IN SECTOR`, 'ships')
    }
  }
}

// ── Wildfires: batched count ──

function processWildfires(
  entities: TrackingEntity[],
  category: IntelEvent['category']
): void {
  if (entities.length === 0) return
  const key = 'fire-count'
  if (shouldEmit(key, SUMMARY_COOLDOWN)) {
    push(
      category,
      entities.length > 50 ? 'watch' : 'info',
      `${entities.length} FIRE HOTSPOTS DETECTED`,
      'wildfires'
    )
  }
}

// ── Lightning: count ──

function processLightning(
  entities: TrackingEntity[],
  category: IntelEvent['category']
): void {
  if (entities.length === 0) return
  const key = 'ltg-count'
  if (shouldEmit(key, SUMMARY_COOLDOWN)) {
    push(category, 'info', `${entities.length} LIGHTNING STRIKES IN VIEW`, 'lightning')
  }
}

// ── Air Quality: worst AQI ──

function processAirQuality(
  entities: TrackingEntity[],
  category: IntelEvent['category']
): void {
  if (entities.length === 0) return

  const worst = entities.reduce((max, e) => {
    const aqi = e.metadata?.aqi as number | undefined ?? 0
    return aqi > max ? aqi : max
  }, 0)

  if (worst === 0) return

  const key = 'aqi-worst'
  if (shouldEmit(key, SUMMARY_COOLDOWN)) {
    let severity: IntelEvent['severity'] = 'info'
    let label = 'GOOD'
    if (worst > 300) { severity = 'critical'; label = 'HAZARDOUS' }
    else if (worst > 200) { severity = 'alert'; label = 'VERY UNHEALTHY' }
    else if (worst > 150) { severity = 'watch'; label = 'UNHEALTHY' }
    else if (worst > 100) { severity = 'watch'; label = 'SENSITIVE' }
    else if (worst > 50) { severity = 'info'; label = 'MODERATE' }

    push(
      category,
      severity,
      `WORST AQI IN VIEW: ${worst} (${label})`,
      'air-quality'
    )
  }
}

// ── ISS: periodic position ──

function processISS(
  entities: TrackingEntity[],
  category: IntelEvent['category']
): void {
  if (entities.length === 0) return
  const iss = entities[0]
  const key = 'iss-pos'
  if (shouldEmit(key, ISS_COOLDOWN)) {
    const lat = iss.position.lat.toFixed(1)
    const lon = iss.position.lon.toFixed(1)
    const crew = iss.metadata?.crew as number | undefined
    const crewStr = crew ? ` — ${crew} CREW` : ''
    push(category, 'info', `ISS POSITION: ${lat}°, ${lon}°${crewStr}`, 'iss', iss.id)
  }
}

// ── Observation layers: count in view ──

function processObservation(
  layerId: string,
  entities: TrackingEntity[],
  category: IntelEvent['category']
): void {
  if (entities.length === 0) return
  const key = `obs-${layerId}`
  const nameMap: Record<string, string> = {
    webcams: 'WEBCAMS',
    mapillary: 'STREET IMAGERY POINTS',
    'traffic-cams': 'TRAFFIC CAMERAS'
  }
  const name = nameMap[layerId] ?? layerId.toUpperCase()
  if (shouldEmit(key, SUMMARY_COOLDOWN)) {
    push(category, 'info', `${entities.length} ${name} IN VIEW`, layerId)
  }
}

// ── System events ──

export function emitSystemEvent(
  message: string,
  severity: IntelEvent['severity'] = 'info'
): void {
  push('system', severity, message)
}
