/**
 * Datalastic AIS ship tracking data source.
 * API: https://datalastic.com/api-reference/
 *
 * Uses the /vessel_inradius endpoint to query ships within a radius
 * of the viewport center. Max radius is 50 nautical miles (~93km).
 *
 * Free Starter tier: 20,000 credits/month. Each vessel found = 1 credit.
 * Rate limit: 600 requests/min across all endpoints.
 *
 * The API key is loaded from settings (key: 'datalastic.apiKey').
 */

import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

const API_BASE = 'https://api.datalastic.com/api/v0/vessel_inradius'

/** Max radius the API supports (nautical miles) */
const MAX_RADIUS_NM = 50

/** Convert degrees to radians */
const toRad = (deg: number) => deg * (Math.PI / 180)

/**
 * Estimate the "radius" of a bounding box in nautical miles.
 * Uses the Haversine distance from center to corner, capped at MAX_RADIUS_NM.
 */
function boundsToRadiusNM(bounds: GeoBounds): { lat: number; lon: number; radius: number } {
  const centerLat = (bounds.north + bounds.south) / 2
  const centerLon = (bounds.east + bounds.west) / 2

  // Haversine distance from center to NE corner
  const dLat = toRad(bounds.north - centerLat)
  const dLon = toRad(bounds.east - centerLon)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(centerLat)) * Math.cos(toRad(bounds.north)) * Math.sin(dLon / 2) ** 2
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  const earthRadiusNM = 3440.065 // Earth radius in nautical miles
  const radiusNM = earthRadiusNM * c

  return {
    lat: centerLat,
    lon: centerLon,
    radius: Math.min(Math.ceil(radiusNM), MAX_RADIUS_NM)
  }
}

/** Fields we care about from the Datalastic response */
interface DatalasticVessel {
  uuid: string
  name: string | null
  mmsi: number | null
  imo: number | null
  country_iso: string | null
  type: string | null
  type_specific: string | null
  lat: number | null
  lon: number | null
  speed: number | null      // knots
  course: number | null     // degrees
  heading: number | null    // degrees
  navigational_status: string | null
  destination: string | null
  last_position_UTC: string | null
  callsign?: string | null
}

interface DatalasticResponse {
  data: DatalasticVessel[]
  meta?: {
    next?: string | null
    total?: number
  }
}

export class ShipLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'ships',
    name: 'Ships',
    category: 'tracking',
    color: '#81C784', // --color-ship
    entityType: 'ship',
    pollInterval: 60_000, // 60 seconds - conservative to save credits
    defaultEnabled: false,
    rateLimit: 10, // Max 10 requests per minute
    description: 'Live vessel positions from Datalastic AIS data'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  private apiKey: string | null = null
  private getApiKey: (() => string | null) | null = null

  /**
   * @param apiKeyOrGetter - Either a static API key string, or a function that
   *   returns the current API key (e.g. from SettingsStore). The function form
   *   allows the key to be updated at runtime without recreating the layer.
   */
  constructor(apiKeyOrGetter?: string | (() => string | null)) {
    if (typeof apiKeyOrGetter === 'function') {
      this.getApiKey = apiKeyOrGetter
    } else if (apiKeyOrGetter) {
      this.apiKey = apiKeyOrGetter
    }
  }

  private resolveApiKey(): string | null {
    if (this.getApiKey) return this.getApiKey()
    return this.apiKey
  }

  async init(): Promise<void> {
    this.state.status = 'loading'
  }

  async fetch(bounds?: GeoBounds): Promise<TrackingEntity[]> {
    const apiKey = this.resolveApiKey()
    if (!apiKey) {
      this.state = {
        status: 'error',
        lastUpdate: Date.now(),
        lastError: 'No Datalastic API key configured. Add one in Settings.',
        entityCount: 0
      }
      // Don't throw - just return empty. The status will show the error in UI.
      return []
    }

    if (!bounds) {
      // No viewport info yet, skip
      this.state = { status: 'active', lastUpdate: Date.now(), lastError: null, entityCount: 0 }
      return []
    }

    // Calculate viewport radius. If the user is zoomed way out (>50NM radius),
    // we still query with MAX_RADIUS_NM centered on the viewport.
    const { lat, lon, radius } = boundsToRadiusNM(bounds)

    // Skip if viewport center is clearly invalid
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return []
    }

    try {
      const vessels = await this.queryVessels(apiKey, lat, lon, radius)

      const entities = vessels
        .filter(v => v.lat !== null && v.lon !== null)
        .map(v => this.vesselToEntity(v))

      this.state = {
        status: 'active',
        lastUpdate: Date.now(),
        lastError: null,
        entityCount: entities.length
      }

      return entities
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.state = { ...this.state, status: 'error', lastError: msg }
      throw err
    }
  }

  destroy(): void {
    this.state = { status: 'disabled', lastUpdate: null, lastError: null, entityCount: 0 }
  }

  getState(): LayerState {
    return { ...this.state }
  }

  private async queryVessels(
    apiKey: string,
    lat: number,
    lon: number,
    radius: number
  ): Promise<DatalasticVessel[]> {
    const params = new URLSearchParams({
      'api-key': apiKey,
      lat: lat.toFixed(5),
      lon: lon.toFixed(5),
      radius: String(radius)
    })

    const url = `${API_BASE}?${params}`
    const response = await fetch(url, {
      headers: { 'Accept': 'application/json' },
      signal: AbortSignal.timeout(20000)
    })

    if (!response.ok) {
      if (response.status === 429) {
        throw new Error('Rate limited by Datalastic API')
      }
      if (response.status === 401 || response.status === 403) {
        throw new Error('Invalid or expired Datalastic API key')
      }
      throw new Error(`Datalastic API error: ${response.status} ${response.statusText}`)
    }

    const data: DatalasticResponse = await response.json()

    if (!data.data || !Array.isArray(data.data)) {
      return []
    }

    return data.data
  }

  private vesselToEntity(vessel: DatalasticVessel): TrackingEntity {
    const mmsi = vessel.mmsi ? String(vessel.mmsi) : vessel.uuid
    const name = vessel.name?.trim() || mmsi
    const speedKnots = vessel.speed ?? 0
    const speedMs = speedKnots * 0.514444 // knots to m/s

    // Parse timestamp from "2025-06-11T16:49:00Z" format
    let timestamp = Date.now()
    if (vessel.last_position_UTC) {
      const parsed = new Date(vessel.last_position_UTC).getTime()
      if (!isNaN(parsed)) timestamp = parsed
    }

    // Build a useful sublabel: type + destination
    const sublabelParts: string[] = []
    if (vessel.type_specific) {
      sublabelParts.push(vessel.type_specific)
    } else if (vessel.type) {
      sublabelParts.push(vessel.type)
    }
    if (vessel.destination) {
      sublabelParts.push(`→ ${vessel.destination}`)
    }

    return {
      id: `ship-${mmsi}`,
      layerId: 'ships',
      type: 'ship',
      position: {
        lat: vessel.lat!,
        lon: vessel.lon!,
        alt: 0 // Ships are at sea level
      },
      velocity: {
        speed: speedMs,
        heading: vessel.course ?? vessel.heading ?? undefined
      },
      label: name,
      sublabel: sublabelParts.join(' ') || vessel.country_iso || undefined,
      timestamp,
      metadata: {
        uuid: vessel.uuid,
        mmsi: vessel.mmsi,
        imo: vessel.imo,
        name: vessel.name,
        callsign: vessel.callsign,
        countryIso: vessel.country_iso,
        type: vessel.type,
        typeSpecific: vessel.type_specific,
        speedKnots,
        course: vessel.course,
        heading: vessel.heading,
        navigationalStatus: vessel.navigational_status,
        destination: vessel.destination,
        lastPositionUTC: vessel.last_position_UTC
      }
    }
  }
}
