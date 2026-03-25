import * as Cesium from 'cesium'
import type { BaseMapId } from '../store/app.store'
import { hasActiveIonToken, setGoogle3DTilesVisible, setOsmBuildingsVisible } from './viewer'

/**
 * Try to get Ion imagery, falling back through multiple assets.
 */
async function getIonImagery(): Promise<Cesium.ImageryProvider> {
  // Try Bing Maps Aerial (asset 2)
  try {
    return await Cesium.IonImageryProvider.fromAssetId(2)
  } catch { /* not available */ }

  // Try Sentinel-2 (asset 3954)
  try {
    return await Cesium.IonImageryProvider.fromAssetId(3954)
  } catch { /* not available */ }

  // Final fallback: free CartoDB dark tiles @2x
  return new Cesium.UrlTemplateImageryProvider({
    url: 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
    credit: new Cesium.Credit('CartoDB / OpenStreetMap'),
    minimumLevel: 0,
    maximumLevel: 20,
    tileWidth: 512,
    tileHeight: 512
  })
}

/**
 * Base map providers configuration.
 */
const baseMapProviders: Record<BaseMapId, () => Cesium.ImageryProvider | Promise<Cesium.ImageryProvider>> = {
  'satellite': () => {
    if (hasActiveIonToken()) {
      return getIonImagery()
    }
    return new Cesium.UrlTemplateImageryProvider({
      url: 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
      credit: new Cesium.Credit('CartoDB / OpenStreetMap'),
      minimumLevel: 0,
      maximumLevel: 20,
      tileWidth: 512,
      tileHeight: 512
    })
  },

  '3d-photorealistic': () => {
    if (hasActiveIonToken()) {
      return getIonImagery()
    }
    return new Cesium.UrlTemplateImageryProvider({
      url: 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
      credit: new Cesium.Credit('CartoDB / OpenStreetMap'),
      minimumLevel: 0,
      maximumLevel: 20,
      tileWidth: 512,
      tileHeight: 512
    })
  },

  'dark': () => {
    // CartoDB Dark Matter @2x retina tiles
    return new Cesium.UrlTemplateImageryProvider({
      url: 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png',
      credit: new Cesium.Credit('CartoDB / OpenStreetMap'),
      minimumLevel: 0,
      maximumLevel: 20,
      tileWidth: 512,
      tileHeight: 512
    })
  },

  'topographic': () => {
    // OpenTopoMap (no @2x available, but decent quality)
    return new Cesium.UrlTemplateImageryProvider({
      url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
      credit: new Cesium.Credit('OpenTopoMap'),
      minimumLevel: 0,
      maximumLevel: 17
    })
  },

  'street': () => {
    // CartoDB Positron: clean, light, high-res street map (Apple Maps vibe)
    return new Cesium.UrlTemplateImageryProvider({
      url: 'https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}@2x.png',
      credit: new Cesium.Credit('CartoDB / OpenStreetMap'),
      minimumLevel: 0,
      maximumLevel: 20,
      tileWidth: 512,
      tileHeight: 512
    })
  }
}

/**
 * Switch the base imagery layer of the viewer.
 * Manages Google 3D Tiles visibility based on selected map.
 */
export async function setBaseMap(viewer: Cesium.Viewer, mapId: BaseMapId): Promise<void> {
  const is3D = mapId === '3d-photorealistic'
  const isStreet = mapId === 'street'

  // Toggle 3D tilesets based on active base map
  if (hasActiveIonToken()) {
    await setGoogle3DTilesVisible(is3D)
    await setOsmBuildingsVisible(isStreet)
  }

  // When Google 3D tiles are active, hide the globe surface to avoid z-fighting.
  // Street + OSM Buildings still needs the globe visible underneath.
  viewer.scene.globe.show = !is3D

  // Disable sun lighting for street/topo so tiles render at full brightness
  viewer.scene.globe.enableLighting = !(isStreet || mapId === 'topographic')

  // Street map: light background
  if (isStreet) {
    viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#e8e8e8')
  } else if (mapId === 'dark') {
    viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#1a1a2e')
  } else {
    viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#0a0a0a')
  }

  // Swap the imagery layer
  const layers = viewer.imageryLayers
  if (layers.length > 0) {
    layers.remove(layers.get(0))
  }

  if (!is3D) {
    const providerOrPromise = baseMapProviders[mapId]()
    const provider = providerOrPromise instanceof Promise
      ? await providerOrPromise
      : providerOrPromise

    layers.addImageryProvider(provider, 0)
  }

  console.log(`Base map switched to: ${mapId}`)
}

/**
 * Get available base map options.
 */
export function getBaseMapOptions(): { id: BaseMapId; name: string }[] {
  return [
    { id: '3d-photorealistic', name: '3D Photorealistic' },
    { id: 'satellite', name: 'Satellite' },
    { id: 'dark', name: 'Dark' },
    { id: 'topographic', name: 'Topographic' },
    { id: 'street', name: 'Street Map' }
  ]
}
