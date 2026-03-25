/**
 * ISS (International Space Station) dedicated tracking layer.
 *
 * Uses CelesTrak TLE for ISS (NORAD #25544) + satellite.js for SGP4 propagation.
 * Also fetches crew information from the Open Notify API.
 *
 * Unlike the general satellite layer, this is a single-entity layer focused
 * specifically on ISS with richer metadata (crew, live feed URL, etc.).
 */

import * as satellite from 'satellite.js'
import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

const ISS_NORAD_ID = 25544
const CELESTRAK_ISS_URL = `https://celestrak.org/NORAD/elements/gp.php?CATNR=${ISS_NORAD_ID}&FORMAT=tle`
const OPEN_NOTIFY_ASTROS_URL = 'http://api.open-notify.org/astros.json'
const ISS_YOUTUBE_LIVE = 'https://www.youtube.com/embed/P9C25Un7xaM?autoplay=1'

interface CrewMember {
  name: string
  craft: string
}

export class ISSLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'iss',
    name: 'ISS Tracker',
    category: 'observation',
    color: '#FFD54F', // warm gold
    entityType: 'satellite',
    pollInterval: 2_000, // Re-propagate every 2s (local SGP4, no network)
    defaultEnabled: false,
    description: 'International Space Station - live position, crew, video feed'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  private satrec: satellite.SatRec | null = null
  private tleLine1 = ''
  private tleLine2 = ''
  private lastTleFetch = 0
  private tleRefreshInterval = 4 * 60 * 60 * 1000 // 4 hours

  private crew: CrewMember[] = []
  private lastCrewFetch = 0
  private crewRefreshInterval = 2 * 60 * 60 * 1000 // 2 hours

  async init(): Promise<void> {
    this.state.status = 'loading'
    await Promise.all([
      this.refreshTLE(),
      this.refreshCrew()
    ])
  }

  async fetch(_bounds?: GeoBounds): Promise<TrackingEntity[]> {
    // Refresh TLE if stale
    if (Date.now() - this.lastTleFetch > this.tleRefreshInterval) {
      this.refreshTLE().catch(err =>
        console.warn('[ISS] TLE refresh failed:', (err as Error).message)
      )
    }

    // Refresh crew if stale
    if (Date.now() - this.lastCrewFetch > this.crewRefreshInterval) {
      this.refreshCrew().catch(err =>
        console.warn('[ISS] Crew refresh failed:', (err as Error).message)
      )
    }

    if (!this.satrec) {
      return []
    }

    const now = new Date()
    const entity = this.propagate(now)
    if (!entity) return []

    this.state = {
      status: 'active',
      lastUpdate: Date.now(),
      lastError: null,
      entityCount: 1
    }

    return [entity]
  }

  destroy(): void {
    this.satrec = null
    this.crew = []
    this.state = { status: 'disabled', lastUpdate: null, lastError: null, entityCount: 0 }
  }

  getState(): LayerState {
    return { ...this.state }
  }

  // ── Private ──

  private async refreshTLE(): Promise<void> {
    try {
      const res = await fetch(CELESTRAK_ISS_URL, { signal: AbortSignal.timeout(15000) })
      if (!res.ok) throw new Error(`CelesTrak ISS: ${res.status}`)

      const text = await res.text()
      const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0)

      // Find TLE lines
      let line1 = ''
      let line2 = ''
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith('1 ') && i + 1 < lines.length && lines[i + 1].startsWith('2 ')) {
          line1 = lines[i]
          line2 = lines[i + 1]
          break
        }
      }

      if (!line1 || !line2) {
        throw new Error('No TLE lines found in CelesTrak response')
      }

      this.tleLine1 = line1
      this.tleLine2 = line2
      this.satrec = satellite.twoline2satrec(line1, line2)
      this.lastTleFetch = Date.now()
      console.log('[ISS] TLE updated')
    } catch (err) {
      const msg = (err as Error).message
      this.state.lastError = msg
      console.error('[ISS] TLE fetch error:', msg)
      // Keep old TLE if available
    }
  }

  private async refreshCrew(): Promise<void> {
    try {
      const res = await fetch(OPEN_NOTIFY_ASTROS_URL, { signal: AbortSignal.timeout(10000) })
      if (!res.ok) throw new Error(`Open Notify: ${res.status}`)

      const data = await res.json() as {
        message?: string
        people?: Array<{ name: string; craft: string }>
      }

      if (data.message !== 'success' || !data.people) {
        throw new Error('Invalid response from Open Notify')
      }

      // Only keep ISS crew (filter out Tiangong etc.)
      this.crew = data.people
        .filter(p => p.craft === 'ISS')
        .map(p => ({ name: p.name, craft: p.craft }))

      this.lastCrewFetch = Date.now()
      console.log(`[ISS] Crew updated: ${this.crew.length} astronauts aboard`)
    } catch (err) {
      console.warn('[ISS] Crew fetch error:', (err as Error).message)
      // Keep old crew data
    }
  }

  private propagate(time: Date): TrackingEntity | null {
    if (!this.satrec) return null

    try {
      const positionAndVelocity = satellite.propagate(this.satrec, time)
      if (!positionAndVelocity) return null
      const posEci = positionAndVelocity.position

      if (typeof posEci === 'boolean' || !posEci) return null

      const gmst = satellite.gstime(time)
      const posGd = satellite.eciToGeodetic(posEci, gmst)

      const lat = satellite.degreesLat(posGd.latitude)
      const lon = satellite.degreesLong(posGd.longitude)
      const alt = posGd.height * 1000 // km to meters

      // Velocity
      const velEci = positionAndVelocity.velocity
      let speed: number | undefined
      if (velEci && typeof velEci !== 'boolean') {
        speed = Math.sqrt(velEci.x ** 2 + velEci.y ** 2 + velEci.z ** 2) * 1000 // km/s to m/s
      }

      const crewNames = this.crew.map(c => c.name)

      return {
        id: `iss-${ISS_NORAD_ID}`,
        layerId: 'iss',
        type: 'satellite',
        position: { lat, lon, alt },
        velocity: { speed },
        label: 'ISS',
        sublabel: `${this.crew.length} crew aboard`,
        timestamp: time.getTime(),
        metadata: {
          noradId: ISS_NORAD_ID,
          line1: this.tleLine1,
          line2: this.tleLine2,
          crewCount: this.crew.length,
          crewNames,
          liveFeedUrl: ISS_YOUTUBE_LIVE,
          orbitAltKm: Math.round(posGd.height),
          speedKmS: speed ? (speed / 1000).toFixed(2) : undefined
        }
      }
    } catch {
      return null
    }
  }
}
