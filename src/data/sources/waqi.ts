/**
 * World Air Quality Index (WAQI) data source.
 * API: https://aqicn.org/json-api/doc/
 *
 * Uses the map bounds endpoint to query AQI stations within the viewport.
 * Free tier: "demo" token for testing, or get a free token at https://aqicn.org/data-platform/token/
 *
 * Endpoint: https://api.waqi.info/v2/map/bounds/?latlng={lat1},{lng1},{lat2},{lng2}&token={token}
 *
 * AQI scale:
 *   0-50:   Good (green)
 *   51-100: Moderate (yellow)
 *   101-150: Unhealthy for Sensitive Groups (orange)
 *   151-200: Unhealthy (red)
 *   201-300: Very Unhealthy (purple)
 *   300+:   Hazardous (maroon)
 */

import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

const WAQI_API = 'https://api.waqi.info/v2/map/bounds/'

interface WAQIStation {
  lat: number
  lon: number
  uid: number
  aqi: string // Can be "-" for no data
  station: {
    name: string
    time?: string
  }
}

interface WAQIResponse {
  status: string
  data: WAQIStation[]
}

export class AirQualityLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'air-quality',
    name: 'Air Quality',
    category: 'environmental',
    color: '#66BB6A', // Green by default (good AQI)
    entityType: 'air-quality',
    pollInterval: 300_000, // 5 minutes (AQI data updates slowly)
    defaultEnabled: false,
    rateLimit: 10,
    description: 'Air Quality Index from WAQI monitoring stations worldwide'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  private getApiKey: (() => string | null) | null = null

  constructor(apiKeyGetter?: () => string | null) {
    if (apiKeyGetter) {
      this.getApiKey = apiKeyGetter
    }
  }

  private resolveToken(): string {
    const key = this.getApiKey?.() ?? null
    // Fallback to demo token if no key configured
    return key || 'demo'
  }

  async init(): Promise<void> {
    this.state.status = 'loading'
  }

  async fetch(bounds?: GeoBounds): Promise<TrackingEntity[]> {
    if (!bounds) {
      this.state = { status: 'active', lastUpdate: Date.now(), lastError: null, entityCount: 0 }
      return []
    }

    try {
      const token = this.resolveToken()
      const latlng = `${bounds.south},${bounds.west},${bounds.north},${bounds.east}`
      const url = `${WAQI_API}?latlng=${latlng}&networks=all&token=${token}`

      const response = await fetch(url, {
        headers: { 'Accept': 'application/json' },
        signal: AbortSignal.timeout(15000)
      })

      if (!response.ok) {
        if (response.status === 429) {
          throw new Error('Rate limited by WAQI API')
        }
        throw new Error(`WAQI API error: ${response.status} ${response.statusText}`)
      }

      const data: WAQIResponse = await response.json()

      if (data.status !== 'ok' || !Array.isArray(data.data)) {
        throw new Error(`WAQI API returned status: ${data.status}`)
      }

      // Filter out stations with no AQI data
      const validStations = data.data.filter(s =>
        s.aqi !== '-' && s.aqi !== '' && !isNaN(parseInt(s.aqi))
      )

      // Cap at 2000 entities for performance
      const stations = validStations.slice(0, 2000)
      const entities = stations.map(s => this.stationToEntity(s))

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

  private stationToEntity(station: WAQIStation): TrackingEntity {
    const aqi = parseInt(station.aqi)
    const level = getAQILevel(aqi)

    let timestamp = Date.now()
    if (station.station.time) {
      const parsed = new Date(station.station.time).getTime()
      if (!isNaN(parsed)) timestamp = parsed
    }

    return {
      id: `aqi-${station.uid}`,
      layerId: 'air-quality',
      type: 'air-quality',
      position: {
        lat: station.lat,
        lon: station.lon,
        alt: 0
      },
      label: `AQI ${aqi}`,
      sublabel: `${level.label} · ${station.station.name}`,
      timestamp,
      metadata: {
        uid: station.uid,
        aqi,
        aqiLevel: level.label,
        aqiColor: level.color,
        stationName: station.station.name,
        stationTime: station.station.time
      }
    }
  }
}

/** AQI level classification */
function getAQILevel(aqi: number): { label: string; color: string } {
  if (aqi <= 50) return { label: 'Good', color: '#4CAF50' }
  if (aqi <= 100) return { label: 'Moderate', color: '#FFEB3B' }
  if (aqi <= 150) return { label: 'Unhealthy (Sensitive)', color: '#FF9800' }
  if (aqi <= 200) return { label: 'Unhealthy', color: '#F44336' }
  if (aqi <= 300) return { label: 'Very Unhealthy', color: '#9C27B0' }
  return { label: 'Hazardous', color: '#7B1FA2' }
}
