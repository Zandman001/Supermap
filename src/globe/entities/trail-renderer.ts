/**
 * TrailRenderer - Renders entity flight paths / trails on the CesiumJS globe.
 *
 * Two modes:
 * 1. Accumulated trails: positions buffered from live data updates (aircraft, ships, etc.)
 * 2. Orbit arcs: computed via SGP4 propagation for satellites (full orbit path)
 *
 * Trails are shown when a floating card is opened and hidden when it closes.
 */

import * as Cesium from 'cesium'
import * as satellite from 'satellite.js'
import type { TrackingEntity, EntityType } from '../../data/core/types'
import { getViewer } from '../viewer'

/** Layer color lookup for trail polylines (matches entity-renderer.ts) */
const TRAIL_COLORS: Record<string, Cesium.Color> = {
  flights: Cesium.Color.fromCssColorString('#4FC3F7').withAlpha(0.7),
  ships: Cesium.Color.fromCssColorString('#81C784').withAlpha(0.7),
  satellites: Cesium.Color.fromCssColorString('#CE93D8').withAlpha(0.7),
  earthquakes: Cesium.Color.fromCssColorString('#FF8A65').withAlpha(0.7),
  wildfires: Cesium.Color.fromCssColorString('#FF7043').withAlpha(0.7),
  'air-quality': Cesium.Color.fromCssColorString('#66BB6A').withAlpha(0.7),
  lightning: Cesium.Color.fromCssColorString('#FFF176').withAlpha(0.7)
}

const DEFAULT_TRAIL_COLOR = Cesium.Color.WHITE.withAlpha(0.5)

/** Max trail buffer size per entity type */
const MAX_TRAIL_POINTS: Record<string, number> = {
  aircraft: 300,
  ship: 200,
  satellite: 0,  // Satellites use computed orbits, not accumulated trails
  earthquake: 0, // Events don't move
  wildfire: 0,
  lightning: 0,
  'air-quality': 0
}

/** A single trail position */
interface TrailPoint {
  lat: number
  lon: number
  alt: number
  timestamp: number
}

/** Trail state for a single entity */
interface TrailState {
  layerId: string
  entityType: EntityType
  points: TrailPoint[]
  primitive: Cesium.Primitive | null
}

// ── State ──

/** Position buffer per entity */
const trailBuffers = new Map<string, TrailState>()

/** Currently visible trail entity IDs */
const visibleTrails = new Set<string>()

// ── Public API ──

/**
 * Record a position for an entity. Called on every data update.
 * Only buffers positions for entity types that have moving trails.
 */
export function recordTrailPosition(entity: TrackingEntity): void {
  const maxPoints = MAX_TRAIL_POINTS[entity.type] ?? 0
  if (maxPoints === 0) return // This entity type doesn't accumulate trails

  let trail = trailBuffers.get(entity.id)
  if (!trail) {
    trail = {
      layerId: entity.layerId,
      entityType: entity.type,
      points: [],
      primitive: null
    }
    trailBuffers.set(entity.id, trail)
  }

  const point: TrailPoint = {
    lat: entity.position.lat,
    lon: entity.position.lon,
    alt: entity.position.alt ?? getDefaultAlt(entity.type),
    timestamp: entity.timestamp
  }

  // Only add if position actually changed (avoid duplicate points from identical updates)
  const last = trail.points[trail.points.length - 1]
  if (last && last.lat === point.lat && last.lon === point.lon && last.alt === point.alt) {
    return
  }

  trail.points.push(point)

  // Trim oldest points if buffer exceeds max
  if (trail.points.length > maxPoints) {
    trail.points = trail.points.slice(trail.points.length - maxPoints)
  }

  // If this trail is currently visible, update the polyline
  if (visibleTrails.has(entity.id)) {
    renderTrail(entity.id)
  }
}

/**
 * Show the trail for an entity on the globe.
 * For satellites, computes a full orbit arc.
 * For other types, renders the accumulated position buffer.
 */
export function showTrail(entity: TrackingEntity): void {
  if (visibleTrails.has(entity.id)) return
  visibleTrails.add(entity.id)

  if (entity.type === 'satellite') {
    renderSatelliteOrbit(entity)
  } else {
    renderTrail(entity.id)
  }
}

/**
 * Hide and remove the trail polyline for an entity.
 */
export function hideTrail(entityId: string): void {
  visibleTrails.delete(entityId)
  removeTrailPrimitive(entityId)
}

/**
 * Check if a trail is currently visible.
 */
export function isTrailVisible(entityId: string): boolean {
  return visibleTrails.has(entityId)
}

/**
 * Clear all trail buffers for a layer (when layer is disabled).
 */
export function clearLayerTrails(layerId: string): void {
  for (const [entityId, trail] of trailBuffers) {
    if (trail.layerId === layerId) {
      hideTrail(entityId)
      trailBuffers.delete(entityId)
    }
  }
}

/**
 * Clear everything.
 */
export function clearAllTrails(): void {
  for (const entityId of visibleTrails) {
    removeTrailPrimitive(entityId)
  }
  visibleTrails.clear()
  trailBuffers.clear()
}

// ── Internal: Polyline Rendering ──

function renderTrail(entityId: string): void {
  const trail = trailBuffers.get(entityId)
  if (!trail || trail.points.length < 2) return

  const viewer = getViewer()
  if (!viewer) return

  // Remove old primitive
  removeTrailPrimitive(entityId)

  // Build positions array
  const positions = trail.points.map(p =>
    Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.alt)
  )

  const color = TRAIL_COLORS[trail.layerId] ?? DEFAULT_TRAIL_COLOR

  // Create polyline as a primitive for performance
  const geometryInstances = new Cesium.GeometryInstance({
    geometry: new Cesium.PolylineGeometry({
      positions,
      width: 2.0,
      vertexFormat: Cesium.PolylineMaterialAppearance.VERTEX_FORMAT,
      arcType: Cesium.ArcType.NONE // Straight line segments between points
    }),
    id: `trail-${entityId}`
  })

  const primitive = new Cesium.Primitive({
    geometryInstances,
    appearance: new Cesium.PolylineMaterialAppearance({
      material: Cesium.Material.fromType('Color', {
        color
      })
    }),
    asynchronous: false
  })

  trail.primitive = viewer.scene.primitives.add(primitive)
}

function renderSatelliteOrbit(entity: TrackingEntity): void {
  const viewer = getViewer()
  if (!viewer) return

  const line1 = entity.metadata?.line1 as string | undefined
  const line2 = entity.metadata?.line2 as string | undefined

  if (!line1 || !line2) {
    // No TLE data, fall back to showing accumulated trail if any
    renderTrail(entity.id)
    return
  }

  let satrec: satellite.SatRec
  try {
    satrec = satellite.twoline2satrec(line1, line2)
  } catch {
    console.warn(`Failed to parse TLE for orbit: ${entity.id}`)
    return
  }

  // Compute orbit period from mean motion (rev/day)
  // meanMotion is stored in satrec.no (radians/minute)
  const meanMotionRadMin = satrec.no // radians per minute
  const periodMinutes = (2 * Math.PI) / meanMotionRadMin
  const periodMs = periodMinutes * 60 * 1000

  // Propagate one full orbit: half period back, half period forward
  const now = new Date()
  const halfPeriod = periodMs / 2
  const startTime = new Date(now.getTime() - halfPeriod)
  const endTime = new Date(now.getTime() + halfPeriod)

  // Sample every 30 seconds for smooth curve
  const stepMs = 30_000
  const positions: Cesium.Cartesian3[] = []

  for (let t = startTime.getTime(); t <= endTime.getTime(); t += stepMs) {
    const time = new Date(t)
    try {
      const result = satellite.propagate(satrec, time)
      const posEci = result.position
      if (typeof posEci === 'boolean' || !posEci) continue

      const gmst = satellite.gstime(time)
      const posGd = satellite.eciToGeodetic(posEci, gmst)

      const lat = satellite.degreesLat(posGd.latitude)
      const lon = satellite.degreesLong(posGd.longitude)
      const alt = posGd.height * 1000 // km -> m

      positions.push(Cesium.Cartesian3.fromDegrees(lon, lat, alt))
    } catch {
      // Skip propagation errors
    }
  }

  if (positions.length < 2) return

  // Remove any previous trail
  removeTrailPrimitive(entity.id)

  // Ensure we have a trail state for storing the primitive reference
  let trail = trailBuffers.get(entity.id)
  if (!trail) {
    trail = {
      layerId: entity.layerId,
      entityType: entity.type,
      points: [],
      primitive: null
    }
    trailBuffers.set(entity.id, trail)
  }

  const color = TRAIL_COLORS[entity.layerId] ?? DEFAULT_TRAIL_COLOR

  // Split orbit into segments to avoid long lines crossing the antimeridian
  const segments = splitOrbitSegments(positions)

  const instances = segments.map((seg, i) =>
    new Cesium.GeometryInstance({
      geometry: new Cesium.PolylineGeometry({
        positions: seg,
        width: 1.5,
        vertexFormat: Cesium.PolylineMaterialAppearance.VERTEX_FORMAT,
        arcType: Cesium.ArcType.NONE
      }),
      id: `trail-${entity.id}-seg${i}`
    })
  )

  if (instances.length === 0) return

  const primitive = new Cesium.Primitive({
    geometryInstances: instances,
    appearance: new Cesium.PolylineMaterialAppearance({
      material: Cesium.Material.fromType('Color', {
        color
      })
    }),
    asynchronous: false
  })

  trail.primitive = viewer.scene.primitives.add(primitive)
}

/**
 * Split an orbit path into segments at the antimeridian (+/- 180 lon)
 * to prevent long lines crossing through the Earth.
 */
function splitOrbitSegments(positions: Cesium.Cartesian3[]): Cesium.Cartesian3[][] {
  if (positions.length < 2) return [positions]

  const segments: Cesium.Cartesian3[][] = []
  let current: Cesium.Cartesian3[] = [positions[0]]

  for (let i = 1; i < positions.length; i++) {
    const prevCarto = Cesium.Cartographic.fromCartesian(positions[i - 1])
    const currCarto = Cesium.Cartographic.fromCartesian(positions[i])

    const lonDiff = Math.abs(
      Cesium.Math.toDegrees(currCarto.longitude) -
      Cesium.Math.toDegrees(prevCarto.longitude)
    )

    // If longitude jumps more than 90 degrees, we likely crossed the antimeridian
    if (lonDiff > 90) {
      if (current.length >= 2) {
        segments.push(current)
      }
      current = [positions[i]]
    } else {
      current.push(positions[i])
    }
  }

  if (current.length >= 2) {
    segments.push(current)
  }

  return segments
}

function removeTrailPrimitive(entityId: string): void {
  const trail = trailBuffers.get(entityId)
  if (!trail?.primitive) return

  const viewer = getViewer()
  if (viewer) {
    try {
      viewer.scene.primitives.remove(trail.primitive)
    } catch {
      // Primitive may already be destroyed
    }
  }
  trail.primitive = null
}

function getDefaultAlt(type: EntityType): number {
  switch (type) {
    case 'aircraft': return 10000
    case 'ship': return 0
    default: return 0
  }
}
