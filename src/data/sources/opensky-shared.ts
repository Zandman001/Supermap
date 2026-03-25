/**
 * Shared OpenSky Network fetcher + military aircraft classifier.
 *
 * Both FlightLayer (civilian) and MilitaryFlightLayer consume the same
 * OpenSky API response. This module fetches once with a TTL cache so
 * two layers polling at the same rate never double-dip on the API.
 *
 * Military classification uses a combination of:
 *  - ADS-B emitter category 7 (high-performance / military)
 *  - Known ICAO24 hex ranges allocated to military operators
 *  - Known military callsign prefixes (~20 nations covered)
 */

import type { TrackingEntity, GeoBounds } from '../core/types'

// ── OpenSky state vector field indices ──

export const FIELDS = {
  ICAO24: 0,
  CALLSIGN: 1,
  ORIGIN_COUNTRY: 2,
  TIME_POSITION: 3,
  LAST_CONTACT: 4,
  LONGITUDE: 5,
  LATITUDE: 6,
  BARO_ALTITUDE: 7,
  ON_GROUND: 8,
  VELOCITY: 9,
  TRUE_TRACK: 10,
  VERTICAL_RATE: 11,
  SENSORS: 12,
  GEO_ALTITUDE: 13,
  SQUAWK: 14,
  SPI: 15,
  POSITION_SOURCE: 16,
  CATEGORY: 17
} as const

export type OpenSkyState = (string | number | boolean | null | number[])[]

interface OpenSkyResponse {
  time: number
  states: OpenSkyState[] | null
}

interface CachedFetch {
  states: OpenSkyState[]
  time: number // API-reported time (Unix seconds)
  fetchedAt: number // local timestamp
  boundsKey: string
}

// ── Shared fetch cache ──

const CACHE_TTL = 8_000 // 8s (under the 10s poll interval so both layers hit cache)
let lastFetch: CachedFetch | null = null

/**
 * Fetch all OpenSky state vectors, with a TTL cache so concurrent
 * consumers (civilian + military layers) share the same API call.
 */
export async function fetchOpenSkyStates(
  bounds?: GeoBounds,
  credentials?: { username: string; password: string }
): Promise<{ states: OpenSkyState[]; time: number }> {
  const boundsKey = bounds
    ? `${bounds.south.toFixed(2)},${bounds.west.toFixed(2)},${bounds.north.toFixed(2)},${bounds.east.toFixed(2)}`
    : ''

  // Return cached result if fresh enough and same viewport
  if (lastFetch && Date.now() - lastFetch.fetchedAt < CACHE_TTL && lastFetch.boundsKey === boundsKey) {
    return { states: lastFetch.states, time: lastFetch.time }
  }

  // Build URL
  const params = new URLSearchParams()
  if (bounds) {
    params.set('lamin', bounds.south.toFixed(4))
    params.set('lomin', bounds.west.toFixed(4))
    params.set('lamax', bounds.north.toFixed(4))
    params.set('lomax', bounds.east.toFixed(4))
  }
  const query = params.toString()
  const url = query
    ? `https://opensky-network.org/api/states/all?${query}`
    : 'https://opensky-network.org/api/states/all'

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (credentials?.username && credentials.password) {
    const auth = Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')
    headers['Authorization'] = `Basic ${auth}`
  }

  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) })

  if (!response.ok) {
    if (response.status === 429) throw new Error('Rate limited by OpenSky Network')
    throw new Error(`OpenSky API error: ${response.status} ${response.statusText}`)
  }

  const data: OpenSkyResponse = await response.json()
  const states = (data.states ?? []).filter(
    s => s[FIELDS.LATITUDE] !== null && s[FIELDS.LONGITUDE] !== null
  )

  lastFetch = { states, time: data.time, fetchedAt: Date.now(), boundsKey }
  return { states, time: data.time }
}

// ── State vector to TrackingEntity ──

export function stateToEntity(
  state: OpenSkyState,
  apiTime: number,
  layerId: string
): TrackingEntity {
  const icao24 = state[FIELDS.ICAO24] as string
  const callsign = (state[FIELDS.CALLSIGN] as string | null)?.trim() || icao24.toUpperCase()
  const country = state[FIELDS.ORIGIN_COUNTRY] as string
  const lat = state[FIELDS.LATITUDE] as number
  const lon = state[FIELDS.LONGITUDE] as number
  const baroAlt = state[FIELDS.BARO_ALTITUDE] as number | null
  const geoAlt = state[FIELDS.GEO_ALTITUDE] as number | null
  const onGround = state[FIELDS.ON_GROUND] as boolean
  const velocity = state[FIELDS.VELOCITY] as number | null
  const heading = state[FIELDS.TRUE_TRACK] as number | null
  const verticalRate = state[FIELDS.VERTICAL_RATE] as number | null
  const squawk = state[FIELDS.SQUAWK] as string | null
  const category = state[FIELDS.CATEGORY] as number | null

  const prefix = layerId === 'military' ? 'mil' : 'flight'

  return {
    id: `${prefix}-${icao24}`,
    layerId,
    type: 'aircraft',
    position: {
      lat,
      lon,
      alt: geoAlt ?? baroAlt ?? undefined
    },
    velocity: {
      speed: velocity ?? undefined,
      heading: heading ?? undefined,
      verticalRate: verticalRate ?? undefined
    },
    label: callsign,
    sublabel: country,
    timestamp: apiTime * 1000,
    metadata: {
      icao24,
      callsign,
      originCountry: country,
      onGround,
      baroAltitude: baroAlt,
      geoAltitude: geoAlt,
      squawk,
      category: category ?? 0,
      positionSource: state[FIELDS.POSITION_SOURCE],
      military: layerId === 'military'
    }
  }
}

// ── Military Aircraft Classification ──

/**
 * Known military callsign prefixes.
 * Covers US, UK, NATO, and major allied air forces.
 * Sorted longest-first so longer prefixes match before shorter ones.
 */
const MILITARY_CALLSIGN_PREFIXES = [
  // US Military
  'REACH', 'TOPCT', 'VALOR', 'EVAC', 'PEDRO', 'JOLLY', 'COHO',
  'DUKE', 'SPAR', 'KING', 'NAVY', 'ARMY', 'RCH', 'SAM', 'PAT',
  // US misc
  'VIPER', 'ANGRY', 'TREND', 'SWIFT', 'BLADE', 'SKULL', 'FURY',
  'GHOST', 'DOOM', 'HAWK', 'BOLT',
  // Coast Guard
  'CSTGRD', 'USCG',
  // UK (RAF)
  'ASCOT', 'RRR',
  // NATO
  'NATO', 'NAPO',
  // Germany
  'GAF',
  // France
  'FAF', 'CTM',
  // Other NATO nations
  'SHF',  // Swiss
  'HAF',  // Greek
  'IAM',  // Italian
  'PLF',  // Polish
  'BAF',  // Belgian
  'ASCE', // Swedish
  'HVK',  // Icelandic Coast Guard
  // Canada
  'CANFORCE', 'CFC',
  // Australia
  'ASY',
  // Generic military patterns
  'FORCE', 'GUARD', 'RESCUE',
] as const

/**
 * Check if ICAO24 hex falls within known US military allocations.
 * Primary range: ADF7C8 - AEF583 (US DoD block)
 */
function isUSMilitaryHex(hex: number): boolean {
  return hex >= 0xADF7C8 && hex <= 0xAEF583
}

/**
 * Check if ICAO24 hex falls within known UK military allocations.
 * Range: 43C000 - 43CFFF (UK MoD)
 */
function isUKMilitaryHex(hex: number): boolean {
  return hex >= 0x43C000 && hex <= 0x43CFFF
}

/**
 * Check if ICAO24 hex falls within known French military allocations.
 * Range: 3A0000 - 3AFFFF (partial - not all are military)
 * Using a tighter range: 3A0000 - 3A1FFF
 */
function isFrenchMilitaryHex(hex: number): boolean {
  return hex >= 0x3A0000 && hex <= 0x3A1FFF
}

/**
 * Classify whether an OpenSky state vector represents a military aircraft.
 *
 * Uses three signals in priority order:
 *  1. ADS-B category 7 (high-performance, usually military)
 *  2. ICAO24 hex within known military allocations (US, UK, France)
 *  3. Callsign matches known military prefixes
 *
 * This catches the vast majority of military flights visible on ADS-B.
 * Some edge cases (military using civilian transponders, contracted cargo)
 * will slip through to the civilian layer.
 */
export function isMilitaryAircraft(state: OpenSkyState): boolean {
  const category = (state[FIELDS.CATEGORY] as number) ?? 0

  // Category 7 = high-performance (>5g, >400kt) - almost always military
  if (category === 7) return true

  // Check hex ranges (fast integer comparison)
  const icao24 = (state[FIELDS.ICAO24] as string).trim().toLowerCase()
  const hex = parseInt(icao24, 16)
  if (!isNaN(hex)) {
    if (isUSMilitaryHex(hex)) return true
    if (isUKMilitaryHex(hex)) return true
    if (isFrenchMilitaryHex(hex)) return true
  }

  // Check callsign prefixes
  const callsign = ((state[FIELDS.CALLSIGN] as string) ?? '').trim().toUpperCase()
  if (callsign) {
    for (const prefix of MILITARY_CALLSIGN_PREFIXES) {
      if (callsign.startsWith(prefix)) return true
    }
  }

  return false
}
