/**
 * NASA FIRMS wildfire/active fire data source.
 * Data: https://firms.modaps.eosdis.nasa.gov/
 *
 * Uses the freely available VIIRS SNPP near-real-time CSV data.
 * No API key required for the open global 24h dataset.
 *
 * The global CSV is fetched once per poll, then filtered by viewport bounds.
 * File typically contains 5,000-50,000 fire detections depending on season.
 *
 * CSV columns: latitude, longitude, bright_ti4, scan, track, acq_date, acq_time,
 *   satellite, instrument, confidence, version, bright_ti5, frp, daynight, type
 */

import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

/** VIIRS SNPP near-real-time 24h global fire data (open, no API key) */
const FIRMS_CSV_URL =
  'https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_24h.csv'

interface FireDetection {
  latitude: number
  longitude: number
  bright_ti4: number  // Brightness temperature channel 4 (Kelvin)
  bright_ti5: number  // Brightness temperature channel 5 (Kelvin)
  scan: number
  track: number
  acq_date: string    // "YYYY-MM-DD"
  acq_time: string    // "HHMM"
  satellite: string   // "N" for Suomi NPP
  confidence: string  // "low", "nominal", "high"
  frp: number         // Fire Radiative Power (MW)
  daynight: string    // "D" or "N"
  type: number        // 0=presumed vegetation, 1=active volcano, 2=other static, 3=offshore
}

export class WildfireLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'wildfires',
    name: 'Wildfires',
    category: 'environmental',
    color: '#FF7043', // --color-fire
    entityType: 'wildfire',
    pollInterval: 600_000, // 10 minutes (data updates ~every 3 hours)
    defaultEnabled: false,
    rateLimit: 6, // Max 6 requests per minute
    description: 'Active fire detections from NASA FIRMS (VIIRS satellite, last 24h)'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  /** Cached parsed fire data to avoid re-downloading on every poll */
  private cachedFires: FireDetection[] = []
  private cacheTimestamp = 0
  private readonly CACHE_TTL = 300_000 // 5 minutes

  async init(): Promise<void> {
    this.state.status = 'loading'
  }

  async fetch(bounds?: GeoBounds): Promise<TrackingEntity[]> {
    try {
      // Refresh cache if stale
      if (Date.now() - this.cacheTimestamp > this.CACHE_TTL || this.cachedFires.length === 0) {
        await this.fetchCSV()
      }

      // Filter by viewport bounds
      let fires = this.cachedFires
      if (bounds) {
        fires = fires.filter(f =>
          f.latitude >= bounds.south &&
          f.latitude <= bounds.north &&
          f.longitude >= bounds.west &&
          f.longitude <= bounds.east
        )
      }

      // Cap at 5000 entities for performance
      if (fires.length > 5000) {
        // Prioritize high-confidence and high-FRP fires
        fires.sort((a, b) => {
          const confOrder = { high: 0, nominal: 1, low: 2 }
          const confA = confOrder[a.confidence as keyof typeof confOrder] ?? 2
          const confB = confOrder[b.confidence as keyof typeof confOrder] ?? 2
          if (confA !== confB) return confA - confB
          return b.frp - a.frp
        })
        fires = fires.slice(0, 5000)
      }

      const entities = fires.map(f => this.fireToEntity(f))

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
    this.cachedFires = []
    this.cacheTimestamp = 0
    this.state = { status: 'disabled', lastUpdate: null, lastError: null, entityCount: 0 }
  }

  getState(): LayerState {
    return { ...this.state }
  }

  private async fetchCSV(): Promise<void> {
    const response = await fetch(FIRMS_CSV_URL, {
      signal: AbortSignal.timeout(30000) // 30s timeout for large CSV
    })

    if (!response.ok) {
      throw new Error(`FIRMS CSV download failed: ${response.status} ${response.statusText}`)
    }

    const text = await response.text()
    this.cachedFires = this.parseCSV(text)
    this.cacheTimestamp = Date.now()

    console.log(`FIRMS: parsed ${this.cachedFires.length} fire detections`)
  }

  private parseCSV(csv: string): FireDetection[] {
    const lines = csv.split('\n')
    if (lines.length < 2) return []

    // Parse header to find column indices
    const header = lines[0].split(',').map(h => h.trim().toLowerCase())
    const idx = {
      latitude: header.indexOf('latitude'),
      longitude: header.indexOf('longitude'),
      bright_ti4: header.indexOf('bright_ti4'),
      bright_ti5: header.indexOf('bright_ti5'),
      scan: header.indexOf('scan'),
      track: header.indexOf('track'),
      acq_date: header.indexOf('acq_date'),
      acq_time: header.indexOf('acq_time'),
      satellite: header.indexOf('satellite'),
      confidence: header.indexOf('confidence'),
      frp: header.indexOf('frp'),
      daynight: header.indexOf('daynight'),
      type: header.indexOf('type')
    }

    if (idx.latitude === -1 || idx.longitude === -1) {
      throw new Error('FIRMS CSV missing required latitude/longitude columns')
    }

    const fires: FireDetection[] = []

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim()
      if (!line) continue

      const cols = line.split(',')
      const lat = parseFloat(cols[idx.latitude])
      const lon = parseFloat(cols[idx.longitude])

      if (isNaN(lat) || isNaN(lon)) continue

      fires.push({
        latitude: lat,
        longitude: lon,
        bright_ti4: parseFloat(cols[idx.bright_ti4]) || 0,
        bright_ti5: parseFloat(cols[idx.bright_ti5]) || 0,
        scan: parseFloat(cols[idx.scan]) || 0,
        track: parseFloat(cols[idx.track]) || 0,
        acq_date: cols[idx.acq_date] || '',
        acq_time: cols[idx.acq_time] || '',
        satellite: cols[idx.satellite] || '',
        confidence: cols[idx.confidence] || 'nominal',
        frp: parseFloat(cols[idx.frp]) || 0,
        daynight: cols[idx.daynight] || '',
        type: parseInt(cols[idx.type]) || 0
      })
    }

    return fires
  }

  private fireToEntity(fire: FireDetection): TrackingEntity {
    // Create a unique ID from location + acquisition time
    const id = `fire-${fire.latitude.toFixed(4)}-${fire.longitude.toFixed(4)}-${fire.acq_date}-${fire.acq_time}`

    // Parse acquisition timestamp
    let timestamp = Date.now()
    if (fire.acq_date && fire.acq_time) {
      const timeStr = fire.acq_time.padStart(4, '0')
      const h = timeStr.slice(0, 2)
      const m = timeStr.slice(2, 4)
      const parsed = new Date(`${fire.acq_date}T${h}:${m}:00Z`).getTime()
      if (!isNaN(parsed)) timestamp = parsed
    }

    // Build sublabel with confidence and FRP
    const sublabelParts: string[] = []
    if (fire.confidence) {
      sublabelParts.push(fire.confidence.toUpperCase())
    }
    if (fire.frp > 0) {
      sublabelParts.push(`${fire.frp.toFixed(1)} MW`)
    }
    if (fire.daynight) {
      sublabelParts.push(fire.daynight === 'D' ? 'Day' : 'Night')
    }

    return {
      id,
      layerId: 'wildfires',
      type: 'wildfire',
      position: {
        lat: fire.latitude,
        lon: fire.longitude,
        alt: 0
      },
      label: `${fire.frp > 0 ? fire.frp.toFixed(0) + ' MW' : 'Fire'}`,
      sublabel: sublabelParts.join(' · ') || undefined,
      timestamp,
      metadata: {
        brightness_ti4: fire.bright_ti4,
        brightness_ti5: fire.bright_ti5,
        confidence: fire.confidence,
        frp: fire.frp,
        satellite: fire.satellite,
        daynight: fire.daynight,
        fireType: fire.type,
        acqDate: fire.acq_date,
        acqTime: fire.acq_time
      }
    }
  }
}
