/**
 * Webcam layer using the Windy Webcams API v3.
 *
 * Fetches up to 50 webcams near the viewport center with full
 * image/metadata for entity rendering.
 *
 * Requires a free API key from https://api.windy.com/keys
 *
 * Key limitations:
 * - Free tier: thumbnail image URLs expire after 10 minutes
 * - Max 50 webcams per request (1 API call per poll)
 * - Returns snapshots, not live video streams
 */

import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

const WINDY_API_BASE = 'https://api.windy.com/webcams/api/v3/webcams'
const MAX_WEBCAMS = 50
const DETAIL_RADIUS_KM = 250

/** Webcam image set (icon/thumbnail/preview for a single time-of-day) */
interface WindyImageSet {
  icon?: string      // 48x48
  thumbnail?: string // 200x112
  preview?: string   // 400x224
}

interface WindyWebcam {
  webcamId: number
  title: string
  status: string
  location: {
    latitude: number
    longitude: number
    city: string
    region: string
    country: string
    countryCode: string
  }
  // API v3 may return either `image` or `images` depending on the include param
  image?: {
    current: WindyImageSet
    daylight?: WindyImageSet
  }
  images?: {
    current: WindyImageSet
    daylight?: WindyImageSet
  }
  player?: {
    day?: string   // timelapse embed URL
  }
  urls?: {
    detail?: string  // link to windy.com webcam page
  }
}

export class WebcamLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'webcams',
    name: 'Webcams',
    category: 'observation',
    color: '#26C6DA', // cyan
    entityType: 'camera',
    pollInterval: 6_000, // 6 seconds
    defaultEnabled: false,
    description: 'Live webcam snapshots worldwide (Windy Webcams)'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  private getApiKey: () => string | null

  constructor(getApiKey: () => string | null) {
    this.getApiKey = getApiKey
  }

  async init(): Promise<void> {
    this.state.status = 'loading'
  }

  async fetch(bounds?: GeoBounds): Promise<TrackingEntity[]> {
    const apiKey = this.getApiKey()
    if (!apiKey) {
      this.state = {
        status: 'error',
        lastUpdate: null,
        lastError: 'Windy API key not configured. Add it in Settings.',
        entityCount: 0
      }
      return []
    }

    if (!bounds) return []

    // Calculate viewport center
    const centerLat = (bounds.north + bounds.south) / 2
    const centerLon = (bounds.east + bounds.west) / 2

    try {
      const url = `${WINDY_API_BASE}?nearby=${centerLat},${centerLon},${DETAIL_RADIUS_KM}&limit=${MAX_WEBCAMS}&include=images,location,player,urls`

      const res = await fetch(url, {
        headers: {
          'x-windy-api-key': apiKey,
          'Accept': 'application/json'
        },
        signal: AbortSignal.timeout(15000)
      })

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          throw new Error('Invalid Windy API key')
        }
        throw new Error(`Windy API error: ${res.status}`)
      }

      const data = await res.json() as { webcams?: WindyWebcam[] }
      const webcams = data.webcams ?? []

      // Diagnostic logging (first fetch only)
      if (webcams.length > 0) {
        const first = webcams[0]
        const imgSet = first.image ?? first.images
        if (imgSet?.current) {
          const keys = Object.keys(imgSet.current)
          console.log(`[Webcams] ${webcams.length} webcams (image keys: ${keys.join(', ')})`)
        }
      }

      const entities: TrackingEntity[] = webcams
        .filter(wc => wc.status === 'active')
        .map(wc => this.webcamToEntity(wc))

      this.state = {
        status: 'active',
        lastUpdate: Date.now(),
        lastError: null,
        entityCount: entities.length
      }

      return entities
    } catch (err) {
      const msg = (err as Error).message
      this.state = {
        status: 'error',
        lastUpdate: this.state.lastUpdate,
        lastError: msg,
        entityCount: 0
      }
      console.error('[Webcams]', msg)
      return []
    }
  }

  destroy(): void {
    this.state = { status: 'disabled', lastUpdate: null, lastError: null, entityCount: 0 }
  }

  getState(): LayerState {
    return { ...this.state }
  }

  // ── Entity Mapping ──

  private webcamToEntity(wc: WindyWebcam): TrackingEntity {
    const loc = wc.location
    const locationStr = [loc.city, loc.region, loc.country].filter(Boolean).join(', ')

    // API v3 may return `image` or `images` depending on include param
    const imgSet = wc.image ?? wc.images

    // Viewer URL: prefer API-provided detail link, fallback to constructed URL
    const viewerUrl = wc.urls?.detail ?? `https://www.windy.com/webcams/${wc.webcamId}`

    return {
      id: `webcam-${wc.webcamId}`,
      layerId: 'webcams',
      type: 'camera',
      position: {
        lat: loc.latitude,
        lon: loc.longitude,
        alt: 0
      },
      label: wc.title || `Webcam ${wc.webcamId}`,
      sublabel: locationStr,
      timestamp: Date.now(),
      metadata: {
        webcamId: wc.webcamId,
        city: loc.city,
        region: loc.region,
        country: loc.country,
        countryCode: loc.countryCode,
        thumbnailUrl: imgSet?.current?.preview ?? imgSet?.current?.thumbnail ?? null,
        previewUrl: imgSet?.current?.preview ?? null,
        iconUrl: imgSet?.current?.icon ?? null,
        timelapseUrl: wc.player?.day ?? null,
        viewerUrl
      }
    }
  }
}
