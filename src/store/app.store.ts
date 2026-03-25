import { createSignal } from 'solid-js'
import type { TrackingEntity, TimelineState } from '../data/core/types'

export type BaseMapId =
  | '3d-photorealistic'
  | 'satellite'
  | 'dark'
  | 'topographic'
  | 'street'

export interface LayerState {
  id: string
  active: boolean
}

/** A floating info card pinned to a specific entity */
export interface FloatingCardState {
  entityId: string
  layerId: string
  entity: TrackingEntity
  x: number // px from left
  y: number // px from top
}

/** Fullscreen camera viewer state */
export interface FullscreenCameraState {
  entity: TrackingEntity
  layerId: string
}

/** An event in the global intelligence feed */
export interface IntelEvent {
  id: string
  timestamp: number
  category: 'seismic' | 'military' | 'aviation' | 'maritime' | 'environmental' | 'space' | 'observation' | 'system'
  severity: 'info' | 'watch' | 'alert' | 'critical'
  message: string
  layerId?: string
  entityId?: string
}

// ── Base Map ──
const [activeBaseMap, setActiveBaseMap] = createSignal<BaseMapId>('satellite')

// ── Layer Toggles ──
const [activeLayers, setActiveLayers] = createSignal<Record<string, boolean>>({})

// ── Selection ──
const [selectedEntityId, setSelectedEntityId] = createSignal<string | null>(null)

// ── Globe camera info ──
const [cameraCoords, setCameraCoords] = createSignal({ lat: 0, lon: 0 })
const [cameraAltitude, setCameraAltitude] = createSignal('--')
const [cameraHeading, setCameraHeading] = createSignal(0)

// ── Timeline ──
const [isLive, setIsLive] = createSignal(true)
const [playbackSpeed, setPlaybackSpeed] = createSignal(1)
const [timelineState, setTimelineState] = createSignal<TimelineState>({
  mode: 'live',
  currentTime: Date.now(),
  playing: false,
  speed: 1,
  range: null
})

// ── Data sources ──
const [activeSourceCount, setActiveSourceCount] = createSignal(0)
const [entityCounts, setEntityCounts] = createSignal<Record<string, number>>({})

// ── Settings ──
const [settingsOpen, setSettingsOpen] = createSignal(false)
const [settings, setSettings] = createSignal<Record<string, unknown>>({})

// ── Layer Errors ──
const [layerErrors, setLayerErrors] = createSignal<Record<string, string | null>>({})
// ── Intel Feed ──
const MAX_INTEL_EVENTS = 50
const [intelEvents, setIntelEvents] = createSignal<IntelEvent[]>([])

// ── HUD Scan ──
const [hudScanActive, setHudScanActive] = createSignal(false)
const scanState = { timeout: null as ReturnType<typeof setTimeout> | null }

// ── Floating Info Cards ──
const [floatingCards, setFloatingCards] = createSignal<FloatingCardState[]>([])

// ── Fullscreen Camera Viewer ──
const [fullscreenCamera, setFullscreenCamera] = createSignal<FullscreenCameraState | null>(null)

export const appStore = {
  // Base map
  activeBaseMap,
  setActiveBaseMap,

  // Layers
  activeLayers,
  setActiveLayers,
  toggleLayer: (id: string) => {
    setActiveLayers(prev => ({ ...prev, [id]: !prev[id] }))
  },
  isLayerActive: (id: string) => activeLayers()[id] ?? false,
  activeLayerIds: () => Object.entries(activeLayers()).filter(([, v]) => v).map(([k]) => k),

  // Selection
  selectedEntityId,
  setSelectedEntityId,

  // Camera
  cameraCoords,
  setCameraCoords,
  cameraAltitude,
  setCameraAltitude,
  cameraHeading,
  setCameraHeading,

  // Timeline (legacy signals kept for backward compat)
  isLive,
  setIsLive,
  playbackSpeed,
  setPlaybackSpeed,

  // Timeline state (from TimeMachine)
  timelineState,
  setTimelineState,

  // Data sources
  activeSourceCount,
  setActiveSourceCount,
  entityCounts,
  setEntityCounts,
  getEntityCount: (layerId: string) => entityCounts()[layerId] ?? 0,

  // Settings
  settingsOpen,
  setSettingsOpen,
  toggleSettings: () => setSettingsOpen(prev => !prev),
  settings,
  setSettings,
  getSetting: <T = unknown>(key: string, fallback?: T): T =>
    (settings()[key] as T) ?? (fallback as T),

  // Layer errors (propagated from main process)
  layerErrors,
  setLayerError: (layerId: string, error: string | null) => {
    setLayerErrors(prev => ({ ...prev, [layerId]: error }))
  },
  getLayerError: (layerId: string) => layerErrors()[layerId] ?? null,

  // Floating cards
  floatingCards,
  openCard: (entityId: string, layerId: string, entity: TrackingEntity, x: number, y: number) => {
    setFloatingCards(prev => {
      // If card already open for this entity, bring it to front (move to end)
      const existing = prev.find(c => c.entityId === entityId)
      if (existing) {
        return [...prev.filter(c => c.entityId !== entityId), { ...existing, x, y }]
      }
      return [...prev, { entityId, layerId, entity, x, y }]
    })
  },
  closeCard: (entityId: string) => {
    setFloatingCards(prev => prev.filter(c => c.entityId !== entityId))
  },
  updateCardPosition: (entityId: string, x: number, y: number) => {
    setFloatingCards(prev =>
      prev.map(c => c.entityId === entityId ? { ...c, x, y } : c)
    )
  },
  updateCardEntity: (entityId: string, entity: TrackingEntity) => {
    setFloatingCards(prev =>
      prev.map(c => c.entityId === entityId ? { ...c, entity } : c)
    )
  },

  // Fullscreen camera viewer
  fullscreenCamera,
  openFullscreenCamera: (entity: TrackingEntity, layerId: string) => {
    setFullscreenCamera({ entity, layerId })
  },
  closeFullscreenCamera: () => {
    setFullscreenCamera(null)
  },

  // Intel feed
  intelEvents,
  pushIntelEvent: (event: IntelEvent) => {
    setIntelEvents(prev => [...prev, event].slice(-MAX_INTEL_EVENTS))
  },
  clearIntelEvents: () => setIntelEvents([]),

  // HUD scan
  hudScanActive,
  triggerScan: () => {
    if (scanState.timeout) clearTimeout(scanState.timeout)
    setHudScanActive(true)
    scanState.timeout = setTimeout(() => setHudScanActive(false), 1500)
  }
}
