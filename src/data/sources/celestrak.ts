/**
 * Satellite tracking data source.
 * Uses CelesTrak for TLE data and satellite.js for orbit propagation.
 *
 * CelesTrak: Free, no auth needed.
 * - GP data in 3-line TLE format: https://celestrak.org/NORAD/elements/gp.php
 * - Groups: stations (ISS), active, visual, starlink, etc.
 *
 * satellite.js propagates orbits client-side from TLE data.
 * No polling needed for position - just re-propagate from cached TLEs.
 * TLEs are refreshed every ~4 hours.
 */

import * as satellite from 'satellite.js'
import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

const CELESTRAK_BASE = 'https://celestrak.org/NORAD/elements/gp.php'

/** Satellite groups available from CelesTrak */
export type SatelliteGroup =
  | 'stations'     // ISS, Tiangong, etc.
  | 'visual'       // Bright satellites
  | 'active'       // All active satellites (~8000+)
  | 'starlink'     // SpaceX Starlink constellation
  | 'gps-ops'      // GPS satellites
  | 'galileo'      // Galileo constellation
  | 'weather'      // Weather satellites
  | 'last-30-days' // Recently launched

/** Parsed TLE entry from 3-line text format */
interface ParsedTLE {
  name: string
  line1: string
  line2: string
  noradId: number
}

interface CachedSatellite {
  name: string
  noradId: number
  line1: string
  line2: string
  satrec: satellite.SatRec
}

export class SatelliteLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'satellites',
    name: 'Satellites',
    category: 'tracking',
    color: '#CE93D8', // --color-satellite
    entityType: 'satellite',
    pollInterval: 2_000, // Re-propagate positions every 2 seconds
    defaultEnabled: false,
    // No rateLimit here: fetch() does local SGP4 propagation, not network calls.
    // TLE refresh is self-throttled to every 4 hours inside refreshTLEs().
    description: 'Satellite orbits from CelesTrak (SGP4 propagation)'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  private satellites: CachedSatellite[] = []
  private lastTleFetch = 0
  private tleRefreshInterval = 4 * 60 * 60 * 1000 // 4 hours
  private groups: SatelliteGroup[]

  constructor(groups: SatelliteGroup[] = ['stations', 'visual']) {
    this.groups = groups
  }

  async init(): Promise<void> {
    this.state.status = 'loading'
    await this.refreshTLEs()
  }

  async fetch(_bounds?: GeoBounds): Promise<TrackingEntity[]> {
    // Refresh TLEs if stale
    if (Date.now() - this.lastTleFetch > this.tleRefreshInterval) {
      try {
        await this.refreshTLEs()
      } catch (err) {
        // Use cached TLEs if refresh fails
        console.warn('TLE refresh failed, using cached data:', err)
      }
    }

    // Propagate all satellite positions to current time
    const now = new Date()
    const entities: TrackingEntity[] = []

    for (const sat of this.satellites) {
      const entity = this.propagate(sat, now)
      if (entity) entities.push(entity)
    }

    this.state = {
      status: 'active',
      lastUpdate: Date.now(),
      lastError: null,
      entityCount: entities.length
    }

    return entities
  }

  destroy(): void {
    this.satellites = []
    this.state = { status: 'disabled', lastUpdate: null, lastError: null, entityCount: 0 }
  }

  getState(): LayerState {
    return { ...this.state }
  }

  /**
   * Parse CelesTrak 3-line TLE text format.
   *
   * Format:
   *   ISS (ZARYA)             ← line 0: satellite name
   *   1 25544U 98067A ...     ← line 1: TLE line 1
   *   2 25544  51.6338 ...    ← line 2: TLE line 2
   *
   * Lines starting with "1 " and "2 " are TLE data lines.
   * The preceding non-TLE line is the satellite name.
   */
  private parseTLEText(text: string): ParsedTLE[] {
    const results: ParsedTLE[] = []
    const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0)

    let i = 0
    while (i < lines.length) {
      // Look for a TLE line 1 (starts with "1 ")
      if (i + 1 < lines.length && lines[i].startsWith('1 ') && lines[i + 1].startsWith('2 ')) {
        const line1 = lines[i]
        const line2 = lines[i + 1]

        // The name is the line before line1, if it exists and isn't itself a TLE line
        let name = 'UNKNOWN'
        if (i > 0 && !lines[i - 1].startsWith('1 ') && !lines[i - 1].startsWith('2 ')) {
          name = lines[i - 1].trim()
        }

        // Extract NORAD catalog ID from TLE line 2, columns 3-7 (1-indexed)
        const noradStr = line2.substring(2, 7).trim()
        const noradId = parseInt(noradStr, 10)

        if (!isNaN(noradId)) {
          results.push({ name, line1, line2, noradId })
        }

        i += 2 // Skip past both TLE lines
      } else {
        i++ // Move to next line (could be a name line or junk)
      }
    }

    return results
  }

  /** Fetch TLE data from CelesTrak in 3-line text format */
  private async refreshTLEs(): Promise<void> {
    const allTLEs: ParsedTLE[] = []

    for (const group of this.groups) {
      try {
        const url = `${CELESTRAK_BASE}?GROUP=${group}&FORMAT=tle`
        const response = await fetch(url, { signal: AbortSignal.timeout(30000) })

        if (!response.ok) {
          throw new Error(`CelesTrak error: ${response.status}`)
        }

        const text = await response.text()
        const parsed = this.parseTLEText(text)
        allTLEs.push(...parsed)
      } catch (err) {
        console.error(`Failed to fetch TLEs for group "${group}":`, err)
      }
    }

    // Deduplicate by NORAD catalog ID
    const seen = new Set<number>()
    const unique = allTLEs.filter(tle => {
      if (seen.has(tle.noradId)) return false
      seen.add(tle.noradId)
      return true
    })

    // Parse TLEs into satellite records via satellite.js
    this.satellites = unique
      .map(tle => {
        try {
          const satrec = satellite.twoline2satrec(tle.line1, tle.line2)
          return {
            name: tle.name,
            noradId: tle.noradId,
            line1: tle.line1,
            line2: tle.line2,
            satrec
          }
        } catch {
          return null
        }
      })
      .filter((s): s is CachedSatellite => s !== null)

    this.lastTleFetch = Date.now()
    console.log(`Loaded ${this.satellites.length} satellite TLEs from ${this.groups.join(', ')}`)
  }

  /** Propagate a satellite's position to a given time */
  private propagate(sat: CachedSatellite, time: Date): TrackingEntity | null {
    try {
      const positionAndVelocity = satellite.propagate(sat.satrec, time)
      const posEci = positionAndVelocity.position

      if (typeof posEci === 'boolean' || !posEci) return null

      // Convert ECI to geodetic
      const gmst = satellite.gstime(time)
      const posGd = satellite.eciToGeodetic(posEci, gmst)

      const lat = satellite.degreesLat(posGd.latitude)
      const lon = satellite.degreesLong(posGd.longitude)
      const alt = posGd.height * 1000 // km to meters

      // Calculate speed from velocity vector
      const velEci = positionAndVelocity.velocity
      let speed: number | undefined
      if (typeof velEci !== 'boolean' && velEci) {
        speed = Math.sqrt(velEci.x ** 2 + velEci.y ** 2 + velEci.z ** 2) * 1000 // km/s to m/s
      }

      return {
        id: `sat-${sat.noradId}`,
        layerId: 'satellites',
        type: 'satellite',
        position: { lat, lon, alt },
        velocity: { speed },
        label: sat.name,
        sublabel: `NORAD ${sat.noradId}`,
        timestamp: time.getTime(),
        metadata: {
          noradId: sat.noradId,
          line1: sat.line1,
          line2: sat.line2
        }
      }
    } catch {
      return null
    }
  }
}
