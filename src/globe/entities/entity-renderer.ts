/**
 * EntityRenderer - Renders TrackingEntities on the CesiumJS globe.
 * Uses BillboardCollection for performance (handles 10,000+ entities).
 * Entity type determines icon, color, and behavior.
 */

import * as Cesium from 'cesium'
import type { TrackingEntity, EntityType } from '../../data/core/types'
import { getViewer } from '../viewer'

/** Active render collections per layer */
const layerCollections = new Map<string, {
  billboards: Cesium.BillboardCollection
  labels: Cesium.LabelCollection
  polylines?: Cesium.PolylineCollection
  entityMap: Map<string, { billboard: Cesium.Billboard; label: Cesium.Label }>
}>()

/** Layer color lookup (CSS var values resolved at init) */
const LAYER_COLORS: Record<string, Cesium.Color> = {
  flights: Cesium.Color.fromCssColorString('#4FC3F7'),
  military: Cesium.Color.fromCssColorString('#78909C'),
  ships: Cesium.Color.fromCssColorString('#81C784'),
  satellites: Cesium.Color.fromCssColorString('#CE93D8'),
  earthquakes: Cesium.Color.fromCssColorString('#FF8A65'),
  wildfires: Cesium.Color.fromCssColorString('#FF7043'),
  weather: Cesium.Color.fromCssColorString('#4DD0E1'),
  'air-quality': Cesium.Color.fromCssColorString('#66BB6A'),
  lightning: Cesium.Color.fromCssColorString('#FFF176'),
  conflicts: Cesium.Color.fromCssColorString('#EF5350'),
  news: Cesium.Color.fromCssColorString('#90A4AE'),
  iss: Cesium.Color.fromCssColorString('#FFD54F'),
  webcams: Cesium.Color.fromCssColorString('#26C6DA'),
  mapillary: Cesium.Color.fromCssColorString('#00C853'),
  'traffic-cams': Cesium.Color.fromCssColorString('#F57C00')
}

/** Entity icon SVGs encoded as data URIs */
const ENTITY_ICONS: Record<EntityType, string> = {
  aircraft: createSvgIcon('aircraft'),
  ship: createSvgIcon('ship'),
  satellite: createSvgIcon('satellite'),
  earthquake: createSvgIcon('earthquake'),
  wildfire: createSvgIcon('wildfire'),
  'weather-station': createSvgIcon('weather-station'),
  'air-quality': createSvgIcon('air-quality'),
  lightning: createSvgIcon('lightning'),
  camera: createSvgIcon('camera'),
  cable: createSvgIcon('cable'),
  conflict: createSvgIcon('conflict'),
  news: createSvgIcon('news'),
  generic: createSvgIcon('generic')
}

/**
 * Aircraft category icons keyed by OpenSky ADS-B emitter category.
 * 0-1: unknown (default), 2: light, 3-6: commercial jet (small/large/heavy),
 * 7: high-performance/military, 8: rotorcraft, 9: glider, 14: UAV/drone
 */
const AIRCRAFT_CATEGORY_ICONS: Record<number, string> = {
  2: createSvgIcon('aircraft-light'),
  3: createSvgIcon('aircraft-jet'),
  4: createSvgIcon('aircraft-jet'),
  5: createSvgIcon('aircraft-jet'),
  6: createSvgIcon('aircraft-jet'),
  7: createSvgIcon('aircraft-military'),
  8: createSvgIcon('aircraft-heli'),
  9: createSvgIcon('aircraft-glider'),
  14: createSvgIcon('aircraft-drone')
}

/** Resolve the correct icon for an entity, accounting for aircraft category subtypes */
function getEntityIcon(entity: TrackingEntity): string {
  // Mapillary street imagery uses tiny dot markers instead of camera icons
  if (entity.layerId === 'mapillary') {
    return createSvgIcon('street-dot')
  }
  if (entity.type === 'aircraft') {
    // Military layer always gets the military icon regardless of ADS-B category
    if (entity.layerId === 'military') {
      return AIRCRAFT_CATEGORY_ICONS[7] // military delta wing
    }
    // Civilian layer uses category-specific icons
    if (entity.metadata?.category != null) {
      const cat = Number(entity.metadata.category)
      return AIRCRAFT_CATEGORY_ICONS[cat] ?? ENTITY_ICONS.aircraft
    }
  }
  // ISS gets a distinct space station icon
  if (entity.layerId === 'iss') {
    return createSvgIcon('iss')
  }
  return ENTITY_ICONS[entity.type] ?? ENTITY_ICONS.generic
}

/**
 * Update entities for a layer on the globe.
 * Creates/updates/removes billboards as needed.
 */
export function updateLayerEntities(layerId: string, entities: TrackingEntity[]): void {
  const viewer = getViewer()
  if (!viewer) return

  let collection = layerCollections.get(layerId)

  // Create collection if it doesn't exist
  if (!collection) {
    const billboards = viewer.scene.primitives.add(new Cesium.BillboardCollection({
      scene: viewer.scene
    }))
    const labels = viewer.scene.primitives.add(new Cesium.LabelCollection({
      scene: viewer.scene
    }))

    collection = { billboards, labels, entityMap: new Map() }
    layerCollections.set(layerId, collection)
  }

  const color = LAYER_COLORS[layerId] ?? Cesium.Color.WHITE
  const entityIds = new Set<string>()

  // Update or add entities
  for (const entity of entities) {
    entityIds.add(entity.id)
    const position = Cesium.Cartesian3.fromDegrees(
      entity.position.lon,
      entity.position.lat,
      entity.position.alt ?? getDefaultAltitude(entity.type)
    )

    const existing = collection.entityMap.get(entity.id)

    if (existing) {
      // Update existing
      existing.billboard.position = position
      existing.billboard.rotation = entity.velocity?.heading
        ? -Cesium.Math.toRadians(entity.velocity.heading)
        : 0
      // Update icon if aircraft category changed (e.g. first update had no category)
      const newIcon = getEntityIcon(entity)
      if (existing.billboard.image !== newIcon) {
        existing.billboard.image = newIcon
      }
      existing.label.position = position
      existing.label.text = entity.label
    } else {
      // Create new
      const billboard = collection.billboards.add({
        position,
        image: getEntityIcon(entity),
        color,
        scale: entity.layerId === 'mapillary' ? 0.3 : getIconScale(entity.type),
        rotation: entity.velocity?.heading
          ? -Cesium.Math.toRadians(entity.velocity.heading)
          : 0,
        alignedAxis: entity.type === 'aircraft'
          ? Cesium.Cartesian3.UNIT_Z
          : Cesium.Cartesian3.ZERO,
        verticalOrigin: Cesium.VerticalOrigin.CENTER,
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
        heightReference: entity.type === 'earthquake' || entity.type === 'wildfire' || entity.type === 'air-quality' || entity.type === 'lightning' || entity.type === 'camera'
          ? Cesium.HeightReference.CLAMP_TO_GROUND
          : Cesium.HeightReference.NONE,
        // Depth test against the globe so entities behind Earth are occluded.
        // Ground-clamped entities get a small disable distance to prevent z-fighting near terrain.
        disableDepthTestDistance: isGroundClamped(entity.type) ? 10_000 : 0,
        id: entity.id, // For picking
        // Mapillary dots: 100km, other cameras: 500km, rest: no limit
        distanceDisplayCondition: entity.layerId === 'mapillary'
          ? new Cesium.DistanceDisplayCondition(0, 100_000)
          : entity.type === 'camera'
            ? new Cesium.DistanceDisplayCondition(0, 500_000)
            : undefined
      })

      const label = collection.labels.add({
        position,
        text: entity.label,
        font: '11px "Space Mono", monospace',
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new Cesium.Cartesian2(0, -20),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
        heightReference: Cesium.HeightReference.NONE,
        disableDepthTestDistance: isGroundClamped(entity.type) ? 10_000 : 0,
        scale: 0.85,
        show: entity.layerId !== 'mapillary',
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, getLabelDistance(entity.type)),
        id: entity.id
      })

      collection.entityMap.set(entity.id, { billboard, label })
    }
  }

  // Remove entities that are no longer present
  for (const [entityId, { billboard, label }] of collection.entityMap) {
    if (!entityIds.has(entityId)) {
      collection.billboards.remove(billboard)
      collection.labels.remove(label)
      collection.entityMap.delete(entityId)
    }
  }

  // Build sequence polylines for Mapillary street imagery
  if (layerId === 'mapillary') {
    updateMapillaryPolylines(viewer, collection, entities, color)
  }
}

/**
 * Remove all entities for a layer from the globe.
 */
export function clearLayerEntities(layerId: string): void {
  const viewer = getViewer()
  const collection = layerCollections.get(layerId)
  if (!collection || !viewer) return

  viewer.scene.primitives.remove(collection.billboards)
  viewer.scene.primitives.remove(collection.labels)
  if (collection.polylines) {
    viewer.scene.primitives.remove(collection.polylines)
  }
  layerCollections.delete(layerId)
}

/**
 * Remove all entity collections from the globe.
 */
export function clearAllEntities(): void {
  for (const layerId of layerCollections.keys()) {
    clearLayerEntities(layerId)
  }
}

/**
 * Get entity data by ID (for click/hover interactions).
 */
export function getEntityAtScreenPosition(
  x: number,
  y: number
): { entityId: string; layerId: string } | null {
  const viewer = getViewer()
  if (!viewer) return null

  const picked = viewer.scene.pick(new Cesium.Cartesian2(x, y))
  if (!picked || !picked.id) return null

  const entityId = picked.id as string

  // Find which layer this entity belongs to
  for (const [layerId, collection] of layerCollections) {
    if (collection.entityMap.has(entityId)) {
      return { entityId, layerId }
    }
  }

  return null
}

// ── Helpers ──

function isGroundClamped(type: EntityType): boolean {
  return type === 'earthquake' || type === 'wildfire' || type === 'air-quality' || type === 'lightning' || type === 'camera'
}

function getDefaultAltitude(type: EntityType): number {
  switch (type) {
    case 'aircraft': return 10000 // ~10km (will be overridden by real data)
    case 'satellite': return 400000 // ~400km
    case 'earthquake': return 0
    case 'ship': return 0
    case 'wildfire': return 0
    case 'air-quality': return 0
    case 'lightning': return 0
    case 'camera': return 0
    default: return 0
  }
}

function getIconScale(type: EntityType): number {
  switch (type) {
    case 'aircraft': return 0.6
    case 'satellite': return 0.5
    case 'ship': return 0.6
    case 'earthquake': return 0.7
    case 'wildfire': return 0.6
    case 'air-quality': return 0.5
    case 'lightning': return 0.5
    case 'camera': return 0.45
    default: return 0.5
  }
}

function getLabelDistance(type: EntityType): number {
  switch (type) {
    case 'aircraft': return 500_000 // Show labels within 500km
    case 'satellite': return 2_000_000
    case 'ship': return 300_000
    case 'earthquake': return 3_000_000
    case 'wildfire': return 1_000_000
    case 'air-quality': return 500_000
    case 'lightning': return 300_000
    case 'camera': return 200_000
    default: return 500_000
  }
}

/**
 * Build polylines connecting Mapillary images along their capture sequences.
 * Groups entities by sequenceId, sorts by timestamp, draws connected lines.
 */
function updateMapillaryPolylines(
  viewer: Cesium.Viewer,
  collection: { polylines?: Cesium.PolylineCollection },
  entities: TrackingEntity[],
  color: Cesium.Color
): void {
  const oldPolylines = collection.polylines

  // Group entities by sequence ID
  const sequences = new Map<string, TrackingEntity[]>()
  for (const entity of entities) {
    const seqId = entity.metadata?.sequenceId as string | null
    if (!seqId) continue
    let group = sequences.get(seqId)
    if (!group) {
      group = []
      sequences.set(seqId, group)
    }
    group.push(entity)
  }

  // Create new polyline collection
  const polylines = new Cesium.PolylineCollection()
  const lineColor = color.withAlpha(0.8)

  for (const [, group] of sequences) {
    if (group.length < 2) continue

    // Sort by timestamp so the line follows the capture order
    group.sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0))

    const positions = group.map(e =>
      Cesium.Cartesian3.fromDegrees(e.position.lon, e.position.lat, 2)
    )

    polylines.add({
      positions,
      width: 3,
      material: Cesium.Material.fromType('Color', { color: lineColor }),
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 300_000)
    })
  }

  // Add new, then remove old (avoids flicker)
  collection.polylines = viewer.scene.primitives.add(polylines)
  if (oldPolylines) {
    viewer.scene.primitives.remove(oldPolylines)
  }
}

/** Generate a simple SVG icon as a data URI */
function createSvgIcon(type: EntityType | string): string {
  const svgs: Record<string, string> = {
    // Default aircraft (unknown category) — simple top-down planform
    aircraft: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <path d="M12 2L8 9H3l3 6-3 5h5l4 2 4-2h5l-3-5 3-6h-5L12 2z" fill="white" stroke="black" stroke-width="0.5"/>
    </svg>`,

    // Commercial jet (cat 3-6: small/large/high-vortex/heavy) — swept wings, twin engines
    'aircraft-jet': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <path d="M12 1L11 4V8L4 12V14L11 12.5V18L9 19.5V21L12 20L15 21V19.5L13 18V12.5L20 14V12L13 8V4L12 1Z" fill="white" stroke="black" stroke-width="0.4"/>
    </svg>`,

    // Light aircraft (cat 2: Cessna-style) — straight high wings
    'aircraft-light': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <path d="M12 2V8L4 10.5V12L12 11V17L9 18.5V20L12 19L15 20V18.5L12 17V11L20 12V10.5L12 8V2Z" fill="white" stroke="black" stroke-width="0.4"/>
    </svg>`,

    // Helicopter (cat 8) — body + rotor disc
    'aircraft-heli': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <ellipse cx="12" cy="9" rx="8" ry="1.2" fill="white" fill-opacity="0.4" stroke="white" stroke-width="0.6"/>
      <rect x="11" y="3" width="2" height="14" rx="1" fill="white" stroke="black" stroke-width="0.4"/>
      <path d="M9 17L12 21L15 17Z" fill="white" stroke="black" stroke-width="0.4"/>
      <circle cx="12" cy="9" r="1.5" fill="white" stroke="black" stroke-width="0.4"/>
    </svg>`,

    // Military / high-performance (cat 7) — delta wing
    'aircraft-military': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <path d="M12 2L11 6V12L5 18L6 19L12 16V20L10 22H14L12 20V16L18 19L19 18L13 12V6L12 2Z" fill="white" stroke="black" stroke-width="0.4"/>
    </svg>`,

    // Glider (cat 9) — very long narrow wings, slim body
    'aircraft-glider': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <path d="M12 3V9L2 11V12L12 11.5V19L10 20V21L12 20.5L14 21V20L12 19V11.5L22 12V11L12 9V3Z" fill="white" stroke="black" stroke-width="0.4"/>
    </svg>`,

    // Drone/UAV (cat 14) — quadcopter shape
    'aircraft-drone': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <line x1="6" y1="6" x2="18" y2="18" stroke="white" stroke-width="1.5"/>
      <line x1="18" y1="6" x2="6" y2="18" stroke="white" stroke-width="1.5"/>
      <circle cx="6" cy="6" r="3" fill="none" stroke="white" stroke-width="0.8" opacity="0.6"/>
      <circle cx="18" cy="6" r="3" fill="none" stroke="white" stroke-width="0.8" opacity="0.6"/>
      <circle cx="6" cy="18" r="3" fill="none" stroke="white" stroke-width="0.8" opacity="0.6"/>
      <circle cx="18" cy="18" r="3" fill="none" stroke="white" stroke-width="0.8" opacity="0.6"/>
      <rect x="10" y="10" width="4" height="4" rx="1" fill="white" stroke="black" stroke-width="0.4"/>
    </svg>`,

    ship: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <path d="M12 3L6 13h12L12 3z M4 15c2 3 6 4 8 4s6-1 8-4H4z" fill="white" stroke="black" stroke-width="0.5"/>
    </svg>`,

    satellite: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <circle cx="12" cy="12" r="3" fill="white" stroke="black" stroke-width="0.5"/>
      <line x1="8" y1="8" x2="4" y2="4" stroke="white" stroke-width="1.5"/>
      <line x1="16" y1="8" x2="20" y2="4" stroke="white" stroke-width="1.5"/>
      <line x1="8" y1="16" x2="4" y2="20" stroke="white" stroke-width="1.5"/>
      <line x1="16" y1="16" x2="20" y2="20" stroke="white" stroke-width="1.5"/>
    </svg>`,

    earthquake: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <circle cx="12" cy="12" r="8" fill="none" stroke="white" stroke-width="1.5" opacity="0.5"/>
      <circle cx="12" cy="12" r="4" fill="none" stroke="white" stroke-width="1.5" opacity="0.8"/>
      <circle cx="12" cy="12" r="2" fill="white"/>
    </svg>`,

    wildfire: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <path d="M12 2c0 4-4 6-4 10a4 4 0 008 0c0-4-4-6-4-10z" fill="white" stroke="black" stroke-width="0.5"/>
    </svg>`,

    lightning: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <path d="M13 2L6 13h5l-2 9 9-12h-5L13 2z" fill="white" stroke="black" stroke-width="0.5"/>
    </svg>`,

    'air-quality': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <circle cx="12" cy="12" r="8" fill="white" fill-opacity="0.3" stroke="white" stroke-width="1"/>
      <circle cx="12" cy="12" r="5" fill="white" fill-opacity="0.6"/>
      <circle cx="12" cy="12" r="2.5" fill="white"/>
    </svg>`,

    // Camera (webcams, street imagery)
    camera: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <rect x="3" y="7" width="18" height="12" rx="2" fill="white" stroke="black" stroke-width="0.5"/>
      <circle cx="12" cy="13" r="4" fill="none" stroke="black" stroke-width="0.8"/>
      <circle cx="12" cy="13" r="2" fill="black" fill-opacity="0.3"/>
      <rect x="8" y="4" width="8" height="4" rx="1" fill="white" stroke="black" stroke-width="0.4"/>
    </svg>`,

    conflict: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <polygon points="12,2 4,22 12,17 20,22" fill="white" stroke="black" stroke-width="0.5"/>
    </svg>`,

    generic: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <circle cx="12" cy="12" r="6" fill="white" stroke="black" stroke-width="0.5"/>
    </svg>`,

    // ISS - space station with solar panels
    iss: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
      <rect x="10.5" y="5" width="3" height="14" rx="1" fill="white" stroke="black" stroke-width="0.4"/>
      <rect x="2" y="7" width="8" height="3" rx="0.5" fill="white" fill-opacity="0.8" stroke="white" stroke-width="0.4"/>
      <rect x="14" y="7" width="8" height="3" rx="0.5" fill="white" fill-opacity="0.8" stroke="white" stroke-width="0.4"/>
      <rect x="2" y="14" width="8" height="3" rx="0.5" fill="white" fill-opacity="0.8" stroke="white" stroke-width="0.4"/>
      <rect x="14" y="14" width="8" height="3" rx="0.5" fill="white" fill-opacity="0.8" stroke="white" stroke-width="0.4"/>
      <line x1="6" y1="7" x2="6" y2="10" stroke="white" stroke-width="0.3" opacity="0.5"/>
      <line x1="18" y1="7" x2="18" y2="10" stroke="white" stroke-width="0.3" opacity="0.5"/>
      <line x1="6" y1="14" x2="6" y2="17" stroke="white" stroke-width="0.3" opacity="0.5"/>
      <line x1="18" y1="14" x2="18" y2="17" stroke="white" stroke-width="0.3" opacity="0.5"/>
    </svg>`,

    // Street-level imagery dot (Mapillary) — tiny circle marker
    'street-dot': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12" width="12" height="12">
      <circle cx="6" cy="6" r="4" fill="white" stroke="black" stroke-width="0.5"/>
    </svg>`
  }

  // Fallback to generic for undefined types
  const svg = svgs[type] ?? svgs.generic

  return `data:image/svg+xml;base64,${btoa(svg)}`
}
