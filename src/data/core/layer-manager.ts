/**
 * LayerManager - Central registry for all data layers.
 * Runs in the main process. Manages lifecycle, polling, and data distribution.
 */

import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  GeoBounds,
  TrackingEntity,
  DataUpdateMessage,
  LayerStatusMessage
} from './types'
import { IPC_CHANNELS } from './types'
import { RateLimiter } from './rate-limiter'

type SendFn = (channel: string, data: unknown) => void
type RecordFn = (entities: TrackingEntity[]) => void

/** Default minimum interval between recordings per layer (ms) */
const DEFAULT_RECORD_INTERVAL = 60_000 // 60 seconds

export class LayerManager {
  private layers = new Map<string, DataLayer>()
  private timers = new Map<string, ReturnType<typeof setInterval>>()
  private rateLimiters = new Map<string, RateLimiter>()
  private enabledLayers = new Set<string>()
  private currentBounds: GeoBounds | undefined
  private sendToRenderer: SendFn
  private pollingPaused = false

  // History recording
  private recordFn: RecordFn | null = null
  private lastRecordTime = new Map<string, number>()
  private recordInterval = DEFAULT_RECORD_INTERVAL

  constructor(sendToRenderer: SendFn) {
    this.sendToRenderer = sendToRenderer
  }

  /** Set the function used to record entities to history */
  setRecorder(fn: RecordFn, intervalMs: number = DEFAULT_RECORD_INTERVAL): void {
    this.recordFn = fn
    this.recordInterval = intervalMs
  }

  /** Register a data layer (does not start it) */
  register(layer: DataLayer): void {
    const { id } = layer.config
    if (this.layers.has(id)) {
      console.warn(`Layer "${id}" already registered, replacing`)
      this.disable(id)
    }
    this.layers.set(id, layer)

    if (layer.config.rateLimit) {
      this.rateLimiters.set(id, new RateLimiter(layer.config.rateLimit))
    }

    console.log(`Layer registered: ${id} (${layer.config.name})`)
  }

  /** Enable a layer - initializes it and starts polling */
  async enable(layerId: string): Promise<void> {
    const layer = this.layers.get(layerId)
    if (!layer) {
      console.warn(`Cannot enable unknown layer: ${layerId}`)
      return
    }

    if (this.enabledLayers.has(layerId)) return

    this.enabledLayers.add(layerId)
    this.sendStatus(layerId, { status: 'loading', lastUpdate: null, lastError: null, entityCount: 0 })

    try {
      await layer.init()

      if (!this.pollingPaused) {
        await this.fetchLayer(layerId)

        // Start polling if interval > 0
        if (layer.config.pollInterval > 0) {
          const timer = setInterval(() => {
            this.fetchLayer(layerId)
          }, layer.config.pollInterval)
          this.timers.set(layerId, timer)
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`Failed to enable layer "${layerId}":`, msg)
      this.sendStatus(layerId, {
        status: 'error',
        lastUpdate: null,
        lastError: msg,
        entityCount: 0
      })
    }
  }

  /** Disable a layer - stops polling and cleans up */
  disable(layerId: string): void {
    const layer = this.layers.get(layerId)
    if (!layer) return

    this.enabledLayers.delete(layerId)

    // Stop polling
    const timer = this.timers.get(layerId)
    if (timer) {
      clearInterval(timer)
      this.timers.delete(layerId)
    }

    // Send empty update to clear entities from globe
    this.sendToRenderer(IPC_CHANNELS.DATA_UPDATE, {
      type: 'entities:update',
      layerId,
      entities: [],
      timestamp: Date.now()
    } satisfies DataUpdateMessage)

    this.sendStatus(layerId, { status: 'disabled', lastUpdate: null, lastError: null, entityCount: 0 })
  }

  /**
   * Pause all live polling (timers stopped, layers remain enabled).
   * Used by TimeMachine when entering history mode.
   */
  pausePolling(): void {
    if (this.pollingPaused) return
    this.pollingPaused = true

    for (const [layerId, timer] of this.timers) {
      clearInterval(timer)
      this.timers.delete(layerId)
    }
    console.log('Live polling paused')
  }

  /**
   * Resume live polling for all enabled layers.
   * Used by TimeMachine when returning to live mode.
   */
  resumePolling(): void {
    if (!this.pollingPaused) return
    this.pollingPaused = false

    for (const layerId of this.enabledLayers) {
      const layer = this.layers.get(layerId)
      if (!layer) continue

      // Immediately fetch fresh data
      this.fetchLayer(layerId)

      // Restart polling timer
      if (layer.config.pollInterval > 0) {
        const timer = setInterval(() => {
          this.fetchLayer(layerId)
        }, layer.config.pollInterval)
        this.timers.set(layerId, timer)
      }
    }
    console.log('Live polling resumed')
  }

  /** Whether polling is currently paused */
  isPollingPaused(): boolean {
    return this.pollingPaused
  }

  /** Update the current viewport bounds (used for viewport-based queries) */
  setViewport(bounds: GeoBounds): void {
    const hadBounds = !!this.currentBounds
    this.currentBounds = bounds
    if (!hadBounds) {
      console.log(`[LayerManager] Viewport bounds received: N${bounds.north.toFixed(1)} S${bounds.south.toFixed(1)} E${bounds.east.toFixed(1)} W${bounds.west.toFixed(1)}`)
      // First time we get bounds - kick any enabled layers that may have
      // returned [] because bounds were undefined during their first fetch
      if (!this.pollingPaused) {
        for (const layerId of this.enabledLayers) {
          this.fetchLayer(layerId)
        }
      }
    }
  }

  /** Get the set of currently enabled layer IDs */
  getEnabledLayerIds(): string[] {
    return Array.from(this.enabledLayers)
  }

  /** Fetch data for a single layer */
  private async fetchLayer(layerId: string): Promise<void> {
    const layer = this.layers.get(layerId)
    if (!layer || !this.enabledLayers.has(layerId)) return

    // Don't fetch if polling is paused (history mode)
    if (this.pollingPaused) return

    // Check rate limit
    const limiter = this.rateLimiters.get(layerId)
    if (limiter && !limiter.canProceed()) {
      console.log(`Rate limited: ${layerId}`)
      return
    }

    try {
      const entities = await layer.fetch(this.currentBounds)

      // Re-check if layer is still enabled after async fetch.
      // A disable() call during the await would have already sent empty
      // entities + 'disabled' status - don't overwrite with stale data.
      if (!this.enabledLayers.has(layerId)) return

      const now = Date.now()

      // Send entities to renderer (even if empty, to clear stale data)
      this.sendToRenderer(IPC_CHANNELS.DATA_UPDATE, {
        type: 'entities:update',
        layerId,
        entities,
        timestamp: now
      } satisfies DataUpdateMessage)

      // Record to history (throttled per layer)
      this.maybeRecord(layerId, entities, now)

      // Check if the layer set its own error state during fetch
      // (e.g. missing API key returns [] but sets status: 'error' internally)
      const layerState = layer.getState()
      if (layerState.status === 'error') {
        this.sendStatus(layerId, layerState)
      } else {
        this.sendStatus(layerId, {
          status: 'active',
          lastUpdate: now,
          lastError: null,
          entityCount: entities.length
        })
      }

      if (limiter) limiter.record()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`Fetch error for "${layerId}":`, msg)

      const currentState = layer.getState()
      this.sendStatus(layerId, {
        ...currentState,
        status: 'error',
        lastError: msg
      })
    }
  }

  /** Record entities to history, throttled by recordInterval per layer */
  private maybeRecord(layerId: string, entities: TrackingEntity[], now: number): void {
    if (!this.recordFn || entities.length === 0) return

    const last = this.lastRecordTime.get(layerId) ?? 0
    if (now - last < this.recordInterval) return

    this.lastRecordTime.set(layerId, now)
    try {
      this.recordFn(entities)
    } catch (err) {
      console.warn(`History recording failed for ${layerId}:`, (err as Error).message)
    }
  }

  /** Force refresh a specific layer */
  async refresh(layerId: string): Promise<void> {
    if (this.enabledLayers.has(layerId)) {
      const wasPaused = this.pollingPaused
      if (wasPaused) this.pollingPaused = false
      await this.fetchLayer(layerId)
      if (wasPaused) this.pollingPaused = true
    }
  }

  /** Force refresh all enabled layers */
  async refreshAll(): Promise<void> {
    const promises = Array.from(this.enabledLayers).map(id => this.fetchLayer(id))
    await Promise.allSettled(promises)
  }

  /** Get config for all registered layers */
  getLayerConfigs(): DataLayerConfig[] {
    return Array.from(this.layers.values()).map(l => l.config)
  }

  /** Get state of a specific layer */
  getLayerState(layerId: string): LayerState | null {
    const layer = this.layers.get(layerId)
    return layer ? layer.getState() : null
  }

  /** Check if a layer is currently enabled */
  isEnabled(layerId: string): boolean {
    return this.enabledLayers.has(layerId)
  }

  /** Shut down all layers */
  destroy(): void {
    for (const [id] of this.layers) {
      this.disable(id)
    }
    for (const layer of this.layers.values()) {
      layer.destroy()
    }
    this.layers.clear()
    this.rateLimiters.clear()
    this.lastRecordTime.clear()
  }

  private sendStatus(layerId: string, state: LayerState): void {
    this.sendToRenderer(IPC_CHANNELS.LAYER_STATUS, {
      type: 'layer:status',
      layerId,
      state
    } satisfies LayerStatusMessage)
  }
}
