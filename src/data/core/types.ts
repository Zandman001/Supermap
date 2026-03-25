/**
 * Core data layer types for VANTAGE.
 * Every data source (flights, ships, satellites, weather, etc.)
 * implements the DataLayer interface and produces TrackingEntities.
 */

// ── Entity Types ──

/** Unique identifier for any tracked entity */
export type EntityId = string

/** Geographic position with optional altitude */
export interface GeoPosition {
  lat: number
  lon: number
  alt?: number // meters above sea level
}

/** Velocity vector */
export interface Velocity {
  speed?: number // m/s
  heading?: number // degrees, 0 = north, clockwise
  verticalRate?: number // m/s, positive = ascending
}

/** The fundamental tracked object on the globe */
export interface TrackingEntity {
  id: EntityId
  layerId: string
  type: EntityType
  position: GeoPosition
  velocity?: Velocity
  label: string
  sublabel?: string
  timestamp: number // Unix ms when this data was captured
  metadata: Record<string, unknown>
}

/** Categories of tracked entities */
export type EntityType =
  | 'aircraft'
  | 'ship'
  | 'satellite'
  | 'earthquake'
  | 'wildfire'
  | 'weather-station'
  | 'air-quality'
  | 'lightning'
  | 'camera'
  | 'cable'
  | 'conflict'
  | 'news'
  | 'generic'

// ── Data Layer ──

/** Configuration for a data source */
export interface DataLayerConfig {
  id: string
  name: string
  category: LayerCategory
  color: string // CSS color string
  entityType: EntityType
  /** How often to poll in milliseconds (0 = one-shot, -1 = push/websocket) */
  pollInterval: number
  /** Whether this layer is enabled by default */
  defaultEnabled: boolean
  /** Max requests per minute (for rate limiting) */
  rateLimit?: number
  /** Description shown in UI */
  description?: string
}

export type LayerCategory =
  | 'tracking'
  | 'environmental'
  | 'infrastructure'
  | 'geopolitical'
  | 'observation'

/** Status of a data layer */
export type LayerStatus =
  | 'idle'
  | 'loading'
  | 'active'
  | 'error'
  | 'disabled'

/** Runtime state of a data layer */
export interface LayerState {
  status: LayerStatus
  lastUpdate: number | null
  lastError: string | null
  entityCount: number
}

/**
 * The interface every data source must implement.
 * Runs in the main process (Node.js) with full network access.
 */
export interface DataLayer {
  readonly config: DataLayerConfig

  /** Initialize the layer (called once when first enabled) */
  init(): Promise<void>

  /** Fetch latest data. Returns normalized entities. */
  fetch(bounds?: GeoBounds): Promise<TrackingEntity[]>

  /** Clean up resources (called when layer is permanently disabled) */
  destroy(): void

  /** Get current layer state */
  getState(): LayerState
}

/** Geographic bounding box for viewport-based queries */
export interface GeoBounds {
  north: number
  south: number
  east: number
  west: number
  /** Camera height in meters (used for zoom-aware layer behavior) */
  cameraHeight?: number
}

// ── Data Pipeline Messages ──

/** Message sent from main process to renderer via IPC */
export interface DataUpdateMessage {
  type: 'entities:update'
  layerId: string
  entities: TrackingEntity[]
  timestamp: number
}

export interface LayerStatusMessage {
  type: 'layer:status'
  layerId: string
  state: LayerState
}

export interface LayerErrorMessage {
  type: 'layer:error'
  layerId: string
  error: string
  timestamp: number
}

export type DataMessage =
  | DataUpdateMessage
  | LayerStatusMessage
  | LayerErrorMessage

// ── Aircraft Lookup ──

/** Aircraft metadata returned from adsbdb.com */
export interface AircraftInfo {
  type: string | null
  manufacturer: string | null
  model: string | null
  registration: string | null
  owner: string | null
  operatorFlagCode: string | null
}

// ── Timeline / Time Machine ──

export type TimelineMode = 'live' | 'history'

/** State broadcast from TimeMachine to renderer */
export interface TimelineState {
  mode: TimelineMode
  /** Current virtual time (Unix ms). In live mode, this is Date.now(). */
  currentTime: number
  /** Whether playback is active (only meaningful in history mode) */
  playing: boolean
  /** Playback speed multiplier */
  speed: number
  /** Available history range (null if no history recorded yet) */
  range: { start: number; end: number } | null
}

/** Timeline state message (main -> renderer) */
export interface TimelineStateMessage {
  type: 'timeline:state'
  state: TimelineState
}

// ── IPC Channels ──

export const IPC_CHANNELS = {
  // Main -> Renderer
  DATA_UPDATE: 'data:update',
  LAYER_STATUS: 'layer:status',
  TIMELINE_STATE: 'timeline:state',
  // Renderer -> Main
  LAYER_ENABLE: 'layer:enable',
  LAYER_DISABLE: 'layer:disable',
  LAYER_LIST: 'layer:list',
  SET_VIEWPORT: 'viewport:set',

  // Timeline control (Renderer -> Main)
  TIMELINE_SET_MODE: 'timeline:setMode',
  TIMELINE_SEEK: 'timeline:seek',
  TIMELINE_PLAY: 'timeline:play',
  TIMELINE_PAUSE: 'timeline:pause',
  TIMELINE_SET_SPEED: 'timeline:setSpeed',
  TIMELINE_STEP: 'timeline:step',

  // Settings
  SETTINGS_GET: 'settings:get',
  SETTINGS_SET: 'settings:set',

  // Aircraft lookup
  AIRCRAFT_LOOKUP: 'aircraft:lookup',

  // Window
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_MAXIMIZE: 'window:maximize',
  WINDOW_CLOSE: 'window:close'
} as const

// ── Renderer API ──

/** The API shape exposed to the renderer via preload */
export interface VantageRendererAPI {
  // Window controls
  minimize: () => void
  maximize: () => void
  close: () => void
  // Data pipeline
  onDataUpdate: (callback: (data: DataMessage) => void) => () => void
  onLayerStatus: (callback: (data: DataMessage) => void) => () => void
  // Layer control
  enableLayer: (layerId: string) => void
  disableLayer: (layerId: string) => void
  getLayerList: () => Promise<DataLayerConfig[]>
  setViewport: (bounds: GeoBounds) => void
  // Settings
  getSettings: () => Promise<Record<string, unknown>>
  setSetting: (key: string, value: unknown) => Promise<void>
  // Aircraft lookup
  lookupAircraft: (icao24: string) => Promise<AircraftInfo | null>
  // Timeline
  onTimelineState: (callback: (state: TimelineState) => void) => () => void
  timelineSetMode: (mode: TimelineMode) => void
  timelineSeek: (timestamp: number) => void
  timelinePlay: () => void
  timelinePause: () => void
  timelineSetSpeed: (speed: number) => void
  timelineStep: (direction: 'forward' | 'backward') => void
}
