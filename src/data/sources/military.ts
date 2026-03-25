/**
 * Military flight tracking layer.
 *
 * Shares the same OpenSky Network API as FlightLayer but filters for
 * military aircraft only. Classification uses ADS-B category, ICAO24 hex
 * ranges (US DoD, UK MoD, French MoD), and known military callsign prefixes.
 *
 * Uses the shared OpenSky fetcher so both layers can be enabled simultaneously
 * without doubling API calls.
 */

import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'
import {
  fetchOpenSkyStates,
  stateToEntity,
  isMilitaryAircraft
} from './opensky-shared'

export class MilitaryFlightLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'military',
    name: 'Military',
    category: 'tracking',
    color: '#78909C',
    entityType: 'aircraft',
    pollInterval: 10_000,
    defaultEnabled: false,
    rateLimit: 10,
    description: 'Military aircraft tracked via ADS-B (hex ranges, callsigns, category)'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  private credentials?: { username: string; password: string }

  constructor(credentials?: { username: string; password: string }) {
    this.credentials = credentials
  }

  async init(): Promise<void> {
    this.state.status = 'loading'
  }

  async fetch(bounds?: GeoBounds): Promise<TrackingEntity[]> {
    try {
      const { states, time } = await fetchOpenSkyStates(bounds, this.credentials)

      const entities = states
        .filter(s => isMilitaryAircraft(s))
        .map(s => stateToEntity(s, time, 'military'))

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
}
