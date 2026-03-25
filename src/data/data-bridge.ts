/**
 * DataBridge - Renderer-side bridge that connects IPC messages to the SolidJS store
 * and the globe entity renderer.
 *
 * Data flow: Main process -> IPC -> DataBridge -> appStore + EntityRenderer
 */

import { createSignal, createEffect } from 'solid-js'
import { appStore } from '../store/app.store'
import {
  updateLayerEntities,
  clearLayerEntities
} from '../globe/entities/entity-renderer'
import {
  recordTrailPosition,
  clearLayerTrails,
  showTrail,
  hideTrail,
  isTrailVisible
} from '../globe/entities/trail-renderer'
import { setWeatherOverlayVisible } from '../globe/layers/weather-overlay'
import { processEntityUpdate, emitSystemEvent, SENSOR_NAMES } from '../data/intel-feed'
import type {
  DataMessage,
  DataUpdateMessage,
  LayerStatusMessage,
  TrackingEntity,
  LayerState,
  TimelineState
} from '../data/core/types'

// ── Entity Store ──
const [entityStore, setEntityStore] = createSignal<Record<string, TrackingEntity[]>>({})
const [layerStates, setLayerStates] = createSignal<Record<string, LayerState>>({})

/** Get all entities for a specific layer */
export function getLayerEntities(layerId: string): TrackingEntity[] {
  return entityStore()[layerId] ?? []
}

/** Get all entities across all active layers */
export function getAllEntities(): TrackingEntity[] {
  const store = entityStore()
  return Object.values(store).flat()
}

/** Find a specific entity by ID across all layers */
export function getEntityById(entityId: string): TrackingEntity | null {
  const store = entityStore()
  for (const entities of Object.values(store)) {
    const found = entities.find(e => e.id === entityId)
    if (found) return found
  }
  return null
}

/** Get the state of a specific layer */
export function getLayerState(layerId: string): LayerState | null {
  return layerStates()[layerId] ?? null
}

// ── IPC Message Handlers ──

function handleDataUpdate(msg: DataUpdateMessage): void {
  // Update local entity store
  setEntityStore(prev => ({
    ...prev,
    [msg.layerId]: msg.entities
  }))

  // Update entity count in app store (drives UI)
  appStore.setEntityCounts(prev => ({
    ...prev,
    [msg.layerId]: msg.entities.length
  }))

  // Render entities on the globe
  updateLayerEntities(msg.layerId, msg.entities)

  // Feed entity update to intel feed engine
  processEntityUpdate(msg.layerId, msg.entities)

  // Record positions into trail buffers (for flight path rendering)
  for (const entity of msg.entities) {
    recordTrailPosition(entity)
  }

  // Update any open floating cards with fresh entity data
  const openCards = appStore.floatingCards()
  for (const card of openCards) {
    if (card.layerId === msg.layerId) {
      const updated = msg.entities.find(e => e.id === card.entityId)
      if (updated) {
        appStore.updateCardEntity(card.entityId, updated)
      }
    }
  }
}

function handleLayerStatus(msg: LayerStatusMessage): void {
  setLayerStates(prev => ({
    ...prev,
    [msg.layerId]: msg.state
  }))

  // Propagate error state to the UI store
  if (msg.state.status === 'error' && msg.state.lastError) {
    appStore.setLayerError(msg.layerId, msg.state.lastError)
  } else if (msg.state.status === 'active' || msg.state.status === 'disabled') {
    // Clear error when layer recovers or is disabled
    appStore.setLayerError(msg.layerId, null)
  }

  // Special handling for weather layer (tile-based overlay, not entity-based)
  if (msg.layerId === 'weather') {
    if (msg.state.status === 'active') {
      setWeatherOverlayVisible(true)
    } else if (msg.state.status === 'disabled' || msg.state.status === 'error') {
      setWeatherOverlayVisible(false)
    }
  }

  // If layer was disabled, clear its entities and trails from the globe
  if (msg.state.status === 'disabled') {
    clearLayerEntities(msg.layerId)
    clearLayerTrails(msg.layerId)
    setEntityStore(prev => {
      const next = { ...prev }
      delete next[msg.layerId]
      return next
    })
    appStore.setEntityCounts(prev => {
      const next = { ...prev }
      delete next[msg.layerId]
      return next
    })

    // Close any floating cards belonging to this layer
    const cards = appStore.floatingCards()
    for (const card of cards) {
      if (card.layerId === msg.layerId) {
        appStore.closeCard(card.entityId)
      }
    }

    // Close fullscreen viewer if showing an entity from this layer
    const fs = appStore.fullscreenCamera()
    if (fs && fs.layerId === msg.layerId) {
      appStore.closeFullscreenCamera()
    }
  }
}

function handleMessage(msg: DataMessage): void {
  switch (msg.type) {
    case 'entities:update':
      handleDataUpdate(msg)
      break
    case 'layer:status':
      handleLayerStatus(msg)
      break
    case 'layer:error':
      console.error(`Layer error [${msg.layerId}]:`, msg.error)
      break
  }
}

// ── Initialize Bridge ──

let initialized = false

/**
 * Initialize the data bridge. Call once from root component.
 * Sets up IPC listeners and syncs layer toggles to main process.
 */
export function initDataBridge(): () => void {
  if (initialized) {
    console.warn('DataBridge already initialized')
    return () => {}
  }
  initialized = true

  const cleanups: (() => void)[] = []

  // Subscribe to data updates from main
  if (window.api?.onDataUpdate) {
    const unsub = window.api.onDataUpdate(handleMessage)
    cleanups.push(unsub)
  }

  // Subscribe to layer status from main
  if (window.api?.onLayerStatus) {
    const unsub = window.api.onLayerStatus(handleMessage)
    cleanups.push(unsub)
  }

  // Subscribe to timeline state from TimeMachine
  if (window.api?.onTimelineState) {
    const unsub = window.api.onTimelineState((state: TimelineState) => {
      appStore.setTimelineState(state)
      // Sync legacy signals for backward compat
      appStore.setIsLive(state.mode === 'live')
      appStore.setPlaybackSpeed(state.speed)
    })
    cleanups.push(unsub)
  }

  // Sync active source count
  createEffect(() => {
    const counts = appStore.entityCounts()
    const activeCount = Object.entries(counts).filter(([, count]) => count > 0).length
    appStore.setActiveSourceCount(activeCount)
  })

  // Sync trail visibility with open floating cards
  let prevCardIds = new Set<string>()
  createEffect(() => {
    const cards = appStore.floatingCards()
    const currentIds = new Set(cards.map(c => c.entityId))

    // Show trails for newly opened cards
    for (const card of cards) {
      if (!prevCardIds.has(card.entityId) && !isTrailVisible(card.entityId)) {
        showTrail(card.entity)
      }
    }

    // Hide trails for closed cards
    for (const id of prevCardIds) {
      if (!currentIds.has(id)) {
        hideTrail(id)
      }
    }

    prevCardIds = currentIds
  })

  return () => {
    for (const cleanup of cleanups) cleanup()
    initialized = false
  }
}

/**
 * Reactive effect that syncs layer toggle state to main process.
 * Call from within a component's setup (onMount context).
 */
export function syncLayerToggles(): void {
  let prevLayers: Record<string, boolean> = {}

  createEffect(() => {
    const current = appStore.activeLayers()

    for (const [layerId, active] of Object.entries(current)) {
      if (prevLayers[layerId] !== active) {
        if (active) {
          window.api?.enableLayer(layerId)
          // Trigger HUD scan + emit sensor online event
          appStore.triggerScan()
          emitSystemEvent(`SENSOR ONLINE — ${SENSOR_NAMES[layerId] ?? layerId.toUpperCase()}`)
        } else {
          window.api?.disableLayer(layerId)
          emitSystemEvent(`SENSOR OFFLINE — ${SENSOR_NAMES[layerId] ?? layerId.toUpperCase()}`)
        }
      }
    }

    prevLayers = { ...current }
  })
}
