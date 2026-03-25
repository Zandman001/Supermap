/**
 * Traffic Camera layer - Aggregates traffic cameras from multiple free sources.
 *
 * Sources:
 * - TfL JamCam (London, UK): ~900 cameras, no API key needed
 *   GET https://api.tfl.gov.uk/Place/Type/JamCam
 *
 * - Trafikverket (Sweden): ~700 cameras, free API key from
 *   https://api.trafikinfo.trafikverket.se/
 *   POST https://api.trafikinfo.trafikverket.se/v2/data.json
 *
 * Camera list is cached with 10min TTL, filtered by viewport bounds on each fetch.
 */

import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

const TFL_API = 'https://api.tfl.gov.uk/Place/Type/JamCam'
const TRAFIKVERKET_API = 'https://api.trafikinfo.trafikverket.se/v2/data.json'

/** Cache TTL for the full camera list (10 minutes) */
const CACHE_TTL = 10 * 60 * 1000

interface CachedCamera {
  id: string
  name: string
  lat: number
  lon: number
  source: 'tfl' | 'trafikverket'
  imageUrl: string | null
  videoUrl: string | null
  photoTime: string | null
  location: string
}

// ── TfL response types ──

interface TfLPlace {
  id: string
  commonName: string
  lat: number
  lon: number
  additionalProperties?: Array<{ key: string; value: string }>
}

// ── Trafikverket response types ──

interface TrafikverketCamera {
  Id: string
  Name: string
  Description?: string
  Geometry?: { WGS84?: string }
  PhotoUrl?: string
  PhotoTime?: string
  Type?: string
}

interface TrafikverketResponse {
  RESPONSE?: {
    RESULT?: Array<{
      Camera?: TrafikverketCamera[]
    }>
  }
}

/** Parse WKT POINT (lon lat) to {lat, lon} */
function parseWktPoint(wkt: string): { lat: number; lon: number } | null {
  const match = wkt.match(/POINT\s*\(\s*([-\d.]+)\s+([-\d.]+)\s*\)/)
  if (!match) return null
  return { lon: Number.parseFloat(match[1]), lat: Number.parseFloat(match[2]) }
}

export class TrafficCamLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'traffic-cams',
    name: 'Traffic Cameras',
    category: 'observation',
    color: '#F57C00',
    entityType: 'camera',
    pollInterval: 120_000, // 2 min (images refresh on TfL side)
    defaultEnabled: false,
    rateLimit: 6,
    description: 'Live traffic cameras (TfL London + Trafikverket Sweden)'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  private getTrafikverketKey: () => string | null
  private cachedCameras: CachedCamera[] = []
  private cacheTimestamp = 0

  constructor(getTrafikverketKey: () => string | null) {
    this.getTrafikverketKey = getTrafikverketKey
  }

  async init(): Promise<void> {
    this.state.status = 'loading'
  }

  async fetch(bounds?: GeoBounds): Promise<TrackingEntity[]> {
    if (!bounds) {
      console.log('[TrafficCams] No viewport bounds available yet, skipping fetch')
      return []
    }

    const now = Date.now()
    const cacheExpired = now - this.cacheTimestamp > CACHE_TTL

    // Refresh full camera list if cache expired or empty
    if (cacheExpired || this.cachedCameras.length === 0) {
      try {
        await this.refreshCameraList()
        this.cacheTimestamp = Date.now()
      } catch (err) {
        const msg = (err as Error).message
        // If we have cached data, log warning but use stale cache
        if (this.cachedCameras.length > 0) {
          console.warn(`[TrafficCams] Cache refresh failed, using stale data: ${msg}`)
        } else {
          this.state = {
            status: 'error',
            lastUpdate: this.state.lastUpdate,
            lastError: msg,
            entityCount: 0
          }
          console.error('[TrafficCams]', msg)
          return []
        }
      }
    }

    // Filter cameras by viewport bounds
    const filtered = this.cachedCameras.filter(cam =>
      cam.lat >= bounds.south &&
      cam.lat <= bounds.north &&
      cam.lon >= bounds.west &&
      cam.lon <= bounds.east
    )

    const entities = filtered.map(cam => this.cameraToEntity(cam))

    this.state = {
      status: 'active',
      lastUpdate: Date.now(),
      lastError: null,
      entityCount: entities.length
    }

    return entities
  }

  destroy(): void {
    this.state = { status: 'disabled', lastUpdate: null, lastError: null, entityCount: 0 }
    this.cachedCameras = []
    this.cacheTimestamp = 0
  }

  getState(): LayerState {
    return { ...this.state }
  }

  // ── Fetch full camera list from all sources ──

  private async refreshCameraList(): Promise<void> {
    const results = await Promise.allSettled([
      this.fetchTfL(),
      this.fetchTrafikverket()
    ])

    const cameras: CachedCamera[] = []

    for (const result of results) {
      if (result.status === 'fulfilled') {
        cameras.push(...result.value)
      } else {
        console.warn('[TrafficCams] Source failed:', result.reason)
      }
    }

    if (cameras.length === 0 && this.cachedCameras.length === 0) {
      throw new Error('No traffic camera sources available')
    }

    if (cameras.length > 0) {
      this.cachedCameras = cameras
      console.log(`[TrafficCams] Cached ${cameras.length} cameras total`)
    }
  }

  // ── TfL JamCam (London) ──

  private async fetchTfL(): Promise<CachedCamera[]> {
    console.log('[TrafficCams] Fetching TfL JamCam list...')

    const res = await fetch(TFL_API, {
      headers: { 'Accept': 'application/json' },
      signal: AbortSignal.timeout(15000)
    })

    if (!res.ok) {
      throw new Error(`TfL API error: ${res.status}`)
    }

    const places = await res.json() as TfLPlace[]
    console.log(`[TrafficCams] TfL returned ${places.length} cameras`)

    return places.map(place => {
      const props = place.additionalProperties ?? []
      const imageUrl = props.find(p => p.key === 'imageUrl')?.value ?? null
      const videoUrl = props.find(p => p.key === 'videoUrl')?.value ?? null

      return {
        id: `tfl-${place.id}`,
        name: place.commonName || `TfL Camera ${place.id}`,
        lat: place.lat,
        lon: place.lon,
        source: 'tfl' as const,
        imageUrl,
        videoUrl,
        photoTime: null,
        location: 'London, UK'
      }
    })
  }

  // ── Trafikverket (Sweden) ──

  private async fetchTrafikverket(): Promise<CachedCamera[]> {
    const apiKey = this.getTrafikverketKey()
    if (!apiKey) {
      console.log('[TrafficCams] No Trafikverket API key, skipping Swedish cameras')
      return []
    }

    console.log('[TrafficCams] Fetching Trafikverket camera list...')

    const xmlBody = `<REQUEST>
  <LOGIN authenticationkey="${apiKey}"/>
  <QUERY objecttype="Camera" schemaversion="1">
    <FILTER><EQ name="Active" value="true"/></FILTER>
    <INCLUDE>Name</INCLUDE>
    <INCLUDE>Description</INCLUDE>
    <INCLUDE>Geometry.WGS84</INCLUDE>
    <INCLUDE>PhotoUrl</INCLUDE>
    <INCLUDE>PhotoTime</INCLUDE>
    <INCLUDE>Type</INCLUDE>
    <INCLUDE>Id</INCLUDE>
  </QUERY>
</REQUEST>`

    const res = await fetch(TRAFIKVERKET_API, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml',
        'Accept': 'application/json'
      },
      body: xmlBody,
      signal: AbortSignal.timeout(20000)
    })

    if (!res.ok) {
      if (res.status === 401) {
        throw new Error('Invalid Trafikverket API key')
      }
      throw new Error(`Trafikverket API error: ${res.status}`)
    }

    const data = await res.json() as TrafikverketResponse
    const cameras = data.RESPONSE?.RESULT?.[0]?.Camera ?? []
    console.log(`[TrafficCams] Trafikverket returned ${cameras.length} cameras`)

    const result: CachedCamera[] = []
    for (const cam of cameras) {
      const wkt = cam.Geometry?.WGS84
      if (!wkt) continue

      const coords = parseWktPoint(wkt)
      if (!coords) continue

      result.push({
        id: `tv-${cam.Id}`,
        name: cam.Name || `Camera ${cam.Id}`,
        lat: coords.lat,
        lon: coords.lon,
        source: 'trafikverket',
        imageUrl: cam.PhotoUrl ?? null,
        videoUrl: null,
        photoTime: cam.PhotoTime ?? null,
        location: 'Sweden'
      })
    }

    return result
  }

  // ── Entity conversion ──

  private cameraToEntity(cam: CachedCamera): TrackingEntity {
    const sourceLabel = cam.source === 'tfl' ? 'TfL' : 'Trafikverket'

    return {
      id: cam.id,
      layerId: 'traffic-cams',
      type: 'camera',
      position: {
        lat: cam.lat,
        lon: cam.lon,
        alt: 0
      },
      label: cam.name,
      sublabel: `${sourceLabel} - ${cam.location}`,
      timestamp: cam.photoTime ? new Date(cam.photoTime).getTime() : Date.now(),
      metadata: {
        source: cam.source,
        imageUrl: cam.imageUrl,
        videoUrl: cam.videoUrl,
        photoTime: cam.photoTime,
        location: cam.location
      }
    }
  }
}
