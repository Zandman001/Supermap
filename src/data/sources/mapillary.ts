/**
 * Mapillary street-level imagery layer.
 *
 * Uses the Mapillary Graph API v4 (Meta) to find geolocated street-level
 * images within the current viewport. Requires a free client access token
 * from https://www.mapillary.com/dashboard/developers
 *
 * Images are fetched with their `sequence` ID so the renderer can connect
 * them as polylines along roads (like Google Earth's Street View coverage).
 *
 * Endpoints used:
 * - GET /images?bbox={w},{s},{e},{n}&fields=...&limit=2000
 *   Returns image locations with metadata + sequence grouping
 */

import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

const MAPILLARY_API = 'https://graph.mapillary.com'
const MAX_IMAGES = 2000
/** Max bbox span in degrees. Larger viewports skip fetching. */
const MAX_BBOX_DEGREES = 1

interface MapillaryImage {
  id: string
  geometry: {
    type: 'Point'
    coordinates: [number, number] // [lon, lat]
  }
  captured_at: number // Unix ms
  compass_angle: number
  is_pano: boolean
  sequence?: string // sequence ID for grouping into road lines
  thumb_256_url?: string
  thumb_1024_url?: string
  creator?: { username: string }
}

export class MapillaryLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'mapillary',
    name: 'Street Imagery',
    category: 'observation',
    color: '#00C853', // Mapillary green
    entityType: 'camera',
    pollInterval: 6_000, // 6s - responsive to viewport changes
    defaultEnabled: false,
    description: 'Street-level photos from Mapillary (Meta)'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  private getToken: () => string | null

  constructor(getToken: () => string | null) {
    this.getToken = getToken
  }

  async init(): Promise<void> {
    this.state.status = 'loading'
  }

  async fetch(bounds?: GeoBounds): Promise<TrackingEntity[]> {
    const token = this.getToken()
    if (!token) {
      this.state = {
        status: 'error',
        lastUpdate: null,
        lastError: 'Mapillary token not configured. Add it in Settings.',
        entityCount: 0
      }
      return []
    }

    if (!bounds) return []

    // Street-level imagery only makes sense when zoomed in
    const latSpan = bounds.north - bounds.south
    const lonSpan = bounds.east - bounds.west
    if (latSpan > MAX_BBOX_DEGREES || lonSpan > MAX_BBOX_DEGREES) {
      this.state = {
        status: 'active',
        lastUpdate: Date.now(),
        lastError: null,
        entityCount: 0
      }
      return []
    }

    // Mapillary bbox is west,south,east,north
    const bbox = `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`

    try {
      const fields = 'id,geometry,captured_at,compass_angle,is_pano,sequence,thumb_256_url,thumb_1024_url,creator'
      const url = `${MAPILLARY_API}/images?access_token=${token}&fields=${fields}&bbox=${bbox}&limit=${MAX_IMAGES}`

      const res = await fetch(url, {
        signal: AbortSignal.timeout(15000)
      })

      if (!res.ok) {
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          throw new Error('Invalid Mapillary token. Get one at mapillary.com/dashboard/developers')
        }
        throw new Error(`Mapillary API error: ${res.status}`)
      }

      const data = await res.json() as { data?: MapillaryImage[] }
      const images = data.data ?? []

      if (images.length > 0) {
        const withSeq = images.filter(i => i.sequence).length
        console.log(`[Mapillary] ${images.length} images (${withSeq} with sequence IDs)`)
      }

      const entities: TrackingEntity[] = images.map(img => this.imageToEntity(img))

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
      console.error('[Mapillary]', msg)
      return []
    }
  }

  destroy(): void {
    this.state = { status: 'disabled', lastUpdate: null, lastError: null, entityCount: 0 }
  }

  getState(): LayerState {
    return { ...this.state }
  }

  private imageToEntity(img: MapillaryImage): TrackingEntity {
    const [lon, lat] = img.geometry.coordinates
    const capturedDate = new Date(img.captured_at).toISOString().slice(0, 10)
    const creator = img.creator?.username ?? 'Unknown'

    return {
      id: `mapillary-${img.id}`,
      layerId: 'mapillary',
      type: 'camera',
      position: {
        lat,
        lon,
        alt: 0
      },
      velocity: {
        heading: img.compass_angle
      },
      label: img.is_pano ? 'Panorama' : 'Street Photo',
      sublabel: `${creator} - ${capturedDate}`,
      timestamp: img.captured_at,
      metadata: {
        imageId: img.id,
        sequenceId: img.sequence ?? null,
        capturedAt: img.captured_at,
        compassAngle: img.compass_angle,
        isPano: img.is_pano,
        thumbnailUrl: img.thumb_256_url ?? null,
        previewUrl: img.thumb_1024_url ?? null,
        creator,
        viewerUrl: `https://www.mapillary.com/app/?pKey=${img.id}`
      }
    }
  }
}
