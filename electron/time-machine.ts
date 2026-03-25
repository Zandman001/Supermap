/**
 * TimeMachine - Virtual clock engine for historical data playback.
 *
 * In LIVE mode: inactive, layers poll normally, broadcasts real time.
 * In HISTORY mode: pauses live polling, runs its own tick loop that
 * queries HistoryStore and sends reconstructed entities to the renderer
 * via the same IPC data:update channel.
 */

import type { HistoryStore } from '../src/data/cache/history-store'
import type { LayerManager } from '../src/data/core/layer-manager'
import type { TimelineState, TimelineMode, DataUpdateMessage } from '../src/data/core/types'
import { IPC_CHANNELS } from '../src/data/core/types'

type SendFn = (channel: string, data: unknown) => void

/** How often the playback tick runs (ms) */
const TICK_INTERVAL = 150

/** Step size for step-forward/step-backward (ms) */
const STEP_SIZE = 60_000 // 1 minute

/** How frequently we broadcast timeline state to renderer (ms) */
const STATE_BROADCAST_INTERVAL = 200

export class TimeMachine {
  private historyStore: HistoryStore
  private layerManager: LayerManager
  private sendToRenderer: SendFn

  private mode: TimelineMode = 'live'
  private currentTime = Date.now()
  private playing = false
  private speed = 1
  private range: { start: number; end: number } | null = null

  private tickTimer: ReturnType<typeof setInterval> | null = null
  private stateTimer: ReturnType<typeof setInterval> | null = null
  private lastTickTime = 0

  constructor(
    historyStore: HistoryStore,
    layerManager: LayerManager,
    sendToRenderer: SendFn
  ) {
    this.historyStore = historyStore
    this.layerManager = layerManager
    this.sendToRenderer = sendToRenderer

    // Periodically broadcast state to renderer (even in live mode, for time display)
    this.stateTimer = setInterval(() => {
      this.broadcastState()
    }, STATE_BROADCAST_INTERVAL)
  }

  /** Get current timeline state */
  getState(): TimelineState {
    return {
      mode: this.mode,
      currentTime: this.mode === 'live' ? Date.now() : this.currentTime,
      playing: this.playing,
      speed: this.speed,
      range: this.range
    }
  }

  /** Switch between live and history mode */
  setMode(mode: TimelineMode): void {
    if (mode === this.mode) return

    if (mode === 'history') {
      this.enterHistoryMode()
    } else {
      this.enterLiveMode()
    }
  }

  /** Seek to a specific timestamp (enters history mode if in live) */
  seek(timestamp: number): void {
    if (this.mode === 'live') {
      this.enterHistoryMode()
    }

    // Clamp to available range
    if (this.range) {
      this.currentTime = Math.max(this.range.start, Math.min(this.range.end, timestamp))
    } else {
      this.currentTime = timestamp
    }

    // Immediately render the seeked-to state
    this.renderHistoricalState()
    this.broadcastState()
  }

  /** Start playback (only in history mode) */
  play(): void {
    if (this.mode === 'live') {
      this.enterHistoryMode()
    }

    if (this.playing) return
    this.playing = true
    this.lastTickTime = performance.now()
    this.startTickLoop()
    this.broadcastState()
  }

  /** Pause playback */
  pause(): void {
    this.playing = false
    this.stopTickLoop()
    this.broadcastState()
  }

  /** Set playback speed multiplier */
  setSpeed(speed: number): void {
    this.speed = Math.max(0.25, Math.min(100, speed))
    this.broadcastState()
  }

  /** Step forward or backward by STEP_SIZE */
  step(direction: 'forward' | 'backward'): void {
    if (this.mode === 'live') {
      this.enterHistoryMode()
    }

    this.playing = false
    this.stopTickLoop()

    const delta = direction === 'forward' ? STEP_SIZE : -STEP_SIZE
    this.currentTime += delta

    // Clamp
    if (this.range) {
      this.currentTime = Math.max(this.range.start, Math.min(this.range.end, this.currentTime))
    }

    this.renderHistoricalState()
    this.broadcastState()
  }

  /** Refresh the available time range from the database */
  refreshRange(): void {
    this.range = this.historyStore.getGlobalTimeRange()
  }

  /** Clean up */
  destroy(): void {
    this.stopTickLoop()
    if (this.stateTimer) {
      clearInterval(this.stateTimer)
      this.stateTimer = null
    }
  }

  // ── Private ──

  private enterHistoryMode(): void {
    this.mode = 'history'
    this.refreshRange()

    // Default to "now" (most recent data)
    this.currentTime = this.range ? this.range.end : Date.now()
    this.playing = false

    // Pause live layer polling
    this.layerManager.pausePolling()

    // Render the current historical state
    this.renderHistoricalState()
    this.broadcastState()

    console.log(`[TimeMachine] Entered history mode. Range: ${this.range ? `${new Date(this.range.start).toISOString()} - ${new Date(this.range.end).toISOString()}` : 'none'}`)
  }

  private enterLiveMode(): void {
    this.mode = 'live'
    this.playing = false
    this.stopTickLoop()

    // Resume live layer polling (this will fetch fresh data immediately)
    this.layerManager.resumePolling()

    this.broadcastState()
    console.log('[TimeMachine] Returned to live mode')
  }

  private startTickLoop(): void {
    if (this.tickTimer) return

    this.lastTickTime = performance.now()
    this.tickTimer = setInterval(() => {
      this.tick()
    }, TICK_INTERVAL)
  }

  private stopTickLoop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer)
      this.tickTimer = null
    }
  }

  private tick(): void {
    if (!this.playing || this.mode !== 'history') return

    const now = performance.now()
    const realDt = now - this.lastTickTime
    this.lastTickTime = now

    // Advance virtual time
    this.currentTime += realDt * this.speed

    // Check if we've reached the end of available data
    if (this.range && this.currentTime >= this.range.end) {
      this.currentTime = this.range.end
      this.playing = false
      this.stopTickLoop()
      this.broadcastState()
    }

    this.renderHistoricalState()
  }

  /**
   * Query HistoryStore for all enabled layers at the current virtual time
   * and send results to the renderer.
   */
  private renderHistoricalState(): void {
    const enabledLayerIds = this.layerManager.getEnabledLayerIds()

    for (const layerId of enabledLayerIds) {
      try {
        const entities = this.historyStore.queryLatestPerEntity(layerId, this.currentTime)

        this.sendToRenderer(IPC_CHANNELS.DATA_UPDATE, {
          type: 'entities:update',
          layerId,
          entities,
          timestamp: this.currentTime
        } satisfies DataUpdateMessage)
      } catch (err) {
        // Don't spam errors during playback
        console.warn(`[TimeMachine] Failed to query ${layerId}:`, (err as Error).message)
      }
    }
  }

  private broadcastState(): void {
    // Refresh range periodically so new recordings show up
    if (this.mode === 'live') {
      this.refreshRange()
    }

    this.sendToRenderer(IPC_CHANNELS.TIMELINE_STATE, {
      type: 'timeline:state',
      state: this.getState()
    })
  }
}
