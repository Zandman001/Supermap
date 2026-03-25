/**
 * OpenSky Network civilian flight data source.
 * Free API: https://openskynetwork.github.io/opensky-api/rest.html
 *
 * Anonymous: 10s update interval, 400 requests/day (~0.28/min)
 * Authenticated: 5s update interval, 4000 requests/day (~2.8/min)
 *
 * Uses the shared OpenSky fetcher so the API is only hit once even if
 * both the civilian and military layers are enabled simultaneously.
 *
 * Military aircraft are filtered OUT - they appear on the separate
 * MilitaryFlightLayer instead.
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

export class FlightLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'flights',
    name: 'Flights',
    category: 'tracking',
    color: '#4FC3F7',
    entityType: 'aircraft',
    pollInterval: 10_000,
    defaultEnabled: false,
    rateLimit: 10,
    description: 'Live civilian aircraft from OpenSky Network (ADS-B)'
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
        .filter(s => !isMilitaryAircraft(s))
        .map(s => stateToEntity(s, time, 'flights'))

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
