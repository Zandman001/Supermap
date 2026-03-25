/**
 * USGS Earthquake data source.
 * Free API, no auth needed: https://earthquake.usgs.gov/fdsnws/event/1/
 *
 * GeoJSON feed updated every minute for significant earthquakes.
 * Provides past hour, day, week, and month feeds.
 */

import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

const USGS_FEEDS = {
  'significant-hour': 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_hour.geojson',
  'significant-day': 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_day.geojson',
  'significant-week': 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_week.geojson',
  '4.5-day': 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson',
  '2.5-day': 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson',
  '1.0-day': 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/1.0_day.geojson',
  'all-day': 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson',
  'all-week': 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_week.geojson',
} as const

type FeedId = keyof typeof USGS_FEEDS

interface USGSFeature {
  type: 'Feature'
  properties: {
    mag: number | null
    place: string | null
    time: number // Unix ms
    updated: number
    url: string
    detail: string
    felt: number | null
    cdi: number | null
    mmi: number | null
    alert: string | null // green, yellow, orange, red
    status: string
    tsunami: number
    sig: number
    net: string
    code: string
    ids: string
    sources: string
    types: string
    nst: number | null
    dmin: number | null
    rms: number
    gap: number | null
    magType: string
    type: string // earthquake, quarry blast, etc.
    title: string
  }
  geometry: {
    type: 'Point'
    coordinates: [number, number, number] // [lon, lat, depth_km]
  }
  id: string
}

interface USGSGeoJSON {
  type: 'FeatureCollection'
  metadata: {
    generated: number
    url: string
    title: string
    status: number
    api: string
    count: number
  }
  features: USGSFeature[]
}

export class EarthquakeLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'earthquakes',
    name: 'Earthquakes',
    category: 'environmental',
    color: '#FF8A65', // --color-earthquake
    entityType: 'earthquake',
    pollInterval: 60_000, // 1 minute (USGS updates every ~1 min)
    defaultEnabled: false,
    rateLimit: 5,
    description: 'Recent earthquakes from USGS (worldwide)'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  private feedId: FeedId

  constructor(feedId: FeedId = '2.5-day') {
    this.feedId = feedId
  }

  async init(): Promise<void> {
    this.state.status = 'loading'
  }

  async fetch(_bounds?: GeoBounds): Promise<TrackingEntity[]> {
    try {
      const url = USGS_FEEDS[this.feedId]
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) })

      if (!response.ok) {
        throw new Error(`USGS API error: ${response.status}`)
      }

      const data: USGSGeoJSON = await response.json()

      const entities = data.features
        .filter(f => f.geometry && f.properties.mag !== null)
        .map(f => this.featureToEntity(f))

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

  private featureToEntity(feature: USGSFeature): TrackingEntity {
    const [lon, lat, depthKm] = feature.geometry.coordinates
    const props = feature.properties

    return {
      id: `eq-${feature.id}`,
      layerId: 'earthquakes',
      type: 'earthquake',
      position: {
        lat,
        lon,
        alt: -(depthKm * 1000) // Negative because it's below surface
      },
      label: `M${props.mag?.toFixed(1)} ${props.type ?? 'earthquake'}`,
      sublabel: props.place ?? undefined,
      timestamp: props.time,
      metadata: {
        magnitude: props.mag,
        magType: props.magType,
        depth: depthKm,
        place: props.place,
        felt: props.felt,
        alert: props.alert,
        tsunami: props.tsunami,
        significance: props.sig,
        url: props.url,
        title: props.title,
        status: props.status,
        mmi: props.mmi,
        cdi: props.cdi
      }
    }
  }
}
