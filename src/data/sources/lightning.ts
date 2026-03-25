/**
 * Blitzortung lightning strike data source.
 * Community network: https://www.blitzortung.org/
 *
 * Connects to the Blitzortung websocket server for real-time lightning strike data.
 * Strikes are buffered and returned on each fetch() call (polling at 3s interval).
 *
 * The websocket streams JSON objects with lat, lon, time (nanoseconds), and signal data.
 * No API key required - this is a community-powered network.
 *
 * Strikes older than 10 minutes are automatically pruned from the buffer.
 */

import WebSocket from 'ws'
import type {
  DataLayer,
  DataLayerConfig,
  LayerState,
  TrackingEntity,
  GeoBounds
} from '../core/types'

/** Blitzortung websocket servers (round-robin) */
const WS_SERVERS = [
  'wss://ws1.blitzortung.org/',
  'wss://ws7.blitzortung.org/',
  'wss://ws8.blitzortung.org/'
]

/** Max age for buffered strikes (10 minutes in ms) */
const STRIKE_MAX_AGE = 10 * 60 * 1000

/** Max strikes to keep in buffer */
const MAX_BUFFER_SIZE = 10_000

interface BlitzortungStrike {
  time: number  // nanoseconds since epoch
  lat: number
  lon: number
  alt?: number
  pol?: number  // polarity
  mds?: number
  mcg?: number
  sig?: number[]  // signal strengths from stations
}

interface BufferedStrike {
  lat: number
  lon: number
  timestamp: number // ms since epoch
  polarity: number
  stationCount: number
}

export class LightningLayer implements DataLayer {
  readonly config: DataLayerConfig = {
    id: 'lightning',
    name: 'Lightning',
    category: 'environmental',
    color: '#FFF176', // --color-lightning
    entityType: 'lightning',
    pollInterval: 3_000, // 3 seconds - fast for real-time lightning
    defaultEnabled: false,
    description: 'Real-time lightning strikes from Blitzortung community network'
  }

  private state: LayerState = {
    status: 'idle',
    lastUpdate: null,
    lastError: null,
    entityCount: 0
  }

  private ws: WebSocket | null = null
  private buffer: BufferedStrike[] = []
  private serverIndex = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private isConnecting = false
  private destroyed = false

  async init(): Promise<void> {
    this.state.status = 'loading'
    this.destroyed = false
    this.connect()
  }

  async fetch(bounds?: GeoBounds): Promise<TrackingEntity[]> {
    // Prune old strikes
    const cutoff = Date.now() - STRIKE_MAX_AGE
    this.buffer = this.buffer.filter(s => s.timestamp > cutoff)

    // Filter by viewport bounds if provided
    let strikes = this.buffer
    if (bounds) {
      strikes = strikes.filter(s =>
        s.lat >= bounds.south &&
        s.lat <= bounds.north &&
        s.lon >= bounds.west &&
        s.lon <= bounds.east
      )
    }

    // Cap at 5000 for performance (most recent first)
    if (strikes.length > 5000) {
      strikes = strikes.slice(-5000)
    }

    const entities = strikes.map((s, i) => this.strikeToEntity(s, i))

    this.state = {
      status: this.ws?.readyState === WebSocket.OPEN ? 'active' : 'loading',
      lastUpdate: Date.now(),
      lastError: this.state.lastError,
      entityCount: entities.length
    }

    return entities
  }

  destroy(): void {
    this.destroyed = true
    this.disconnect()
    this.buffer = []
    this.state = { status: 'disabled', lastUpdate: null, lastError: null, entityCount: 0 }
  }

  getState(): LayerState {
    return { ...this.state }
  }

  private connect(): void {
    if (this.destroyed || this.isConnecting) return
    this.isConnecting = true

    const url = WS_SERVERS[this.serverIndex % WS_SERVERS.length]
    this.serverIndex++

    try {
      this.ws = new WebSocket(url, {
        headers: {
          'Origin': 'https://www.blitzortung.org'
        },
        handshakeTimeout: 10000
      })

      this.ws.on('open', () => {
        this.isConnecting = false
        console.log(`Blitzortung WS connected: ${url}`)

        // Subscribe to global lightning data
        // Protocol: send JSON with geographic bounds or region number
        this.ws?.send(JSON.stringify({ a: 111 }))

        this.state.lastError = null
      })

      this.ws.on('message', (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString()) as BlitzortungStrike

          if (typeof msg.lat === 'number' && typeof msg.lon === 'number' && msg.time) {
            const strike: BufferedStrike = {
              lat: msg.lat,
              lon: msg.lon,
              timestamp: msg.time / 1_000_000, // nanoseconds to milliseconds
              polarity: msg.pol ?? 0,
              stationCount: msg.sig?.length ?? 0
            }

            this.buffer.push(strike)

            // Trim buffer if too large
            if (this.buffer.length > MAX_BUFFER_SIZE) {
              this.buffer = this.buffer.slice(-MAX_BUFFER_SIZE)
            }
          }
        } catch {
          // Ignore malformed messages
        }
      })

      this.ws.on('close', () => {
        this.isConnecting = false
        if (!this.destroyed) {
          this.scheduleReconnect()
        }
      })

      this.ws.on('error', (err) => {
        this.isConnecting = false
        const msg = err instanceof Error ? err.message : String(err)
        this.state.lastError = `WebSocket error: ${msg}`
        console.warn(`Blitzortung WS error: ${msg}`)
      })
    } catch (err) {
      this.isConnecting = false
      const msg = err instanceof Error ? err.message : String(err)
      this.state.lastError = `Connection failed: ${msg}`
      this.scheduleReconnect()
    }
  }

  private disconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      this.ws.removeAllListeners()
      if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
        this.ws.close()
      }
      this.ws = null
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer) return

    // Reconnect after 5 seconds with a different server
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.disconnect()
      this.connect()
    }, 5000)
  }

  private strikeToEntity(strike: BufferedStrike, index: number): TrackingEntity {
    const age = Date.now() - strike.timestamp
    const ageLabel = age < 60_000
      ? `${Math.floor(age / 1000)}s ago`
      : `${Math.floor(age / 60_000)}m ago`

    return {
      id: `lightning-${strike.timestamp}-${index}`,
      layerId: 'lightning',
      type: 'lightning',
      position: {
        lat: strike.lat,
        lon: strike.lon,
        alt: 0
      },
      label: ageLabel,
      sublabel: strike.stationCount > 0
        ? `${strike.stationCount} stations`
        : undefined,
      timestamp: strike.timestamp,
      metadata: {
        polarity: strike.polarity,
        stationCount: strike.stationCount,
        ageMs: age
      }
    }
  }
}
