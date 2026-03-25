/**
 * Weather radar overlay data source.
 *
 * Uses RainViewer for free radar precipitation tiles (no API key required).
 * https://www.rainviewer.com/api.html
 *
 * This is a tile-based overlay, not entity-based. The WeatherLayer acts as
 * a status gate in the main process for LayerManager registration.
 * The actual tile imagery is handled renderer-side by weather-overlay.ts.
 */

import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

export class WeatherLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'weather',
    name: 'Weather Radar',
    category: 'environmental',
    color: '#4DD0E1', // --color-weather
    entityType: 'weather-station',
    pollInterval: 300_000, // 5 minutes (RainViewer updates every ~10 min)
    defaultEnabled: false,
    description: 'Precipitation radar overlay from RainViewer (free, global coverage)'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  async init(): Promise<void> {
    this.state.status = 'loading'
  }

  /**
   * Weather layer doesn't return entities - the tile overlay is handled renderer-side.
   * This just marks the layer as active so the renderer knows to show the overlay.
   */
  async fetch(_bounds?: GeoBounds): Promise<TrackingEntity[]> {
    this.state = {
      status: 'active',
      lastUpdate: Date.now(),
      lastError: null,
      entityCount: 0
    }

    return []
  }

  destroy(): void {
    this.state = { status: 'disabled', lastUpdate: null, lastError: null, entityCount: 0 }
  }

  getState(): LayerState {
    return { ...this.state }
  }
}
