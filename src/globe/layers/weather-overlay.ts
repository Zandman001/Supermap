/**
 * Weather Overlay - Renders radar precipitation tiles on the Cesium globe.
 *
 * Uses RainViewer API (free, no API key required) for real-time radar data.
 * https://www.rainviewer.com/api.html
 *
 * RainViewer provides global radar composites updated every 10 minutes.
 * The API returns available timestamps, and tiles are loaded from their CDN.
 *
 * Tile URL: {host}{path}/{size}/{z}/{x}/{y}/{color}/{options}.png
 *   - size: 256 or 512
 *   - color: 1=Universal Blue, 2=TITAN, 6=RAINBOW, 7=Dark Sky
 *   - options: {smooth}_{snow} (1_1 = smoothed with snow)
 *
 * This is a renderer-side module. The WeatherLayer in main process acts as a
 * simple status gate for the LayerManager. All tile loading happens here.
 */

import * as Cesium from 'cesium'
import { getViewer } from '../viewer'

const RAINVIEWER_API = 'https://api.rainviewer.com/public/weather-maps.json'

/** Color scheme for radar tiles (6 = RAINBOW, vivid against dark basemaps) */
const RADAR_COLOR = 6
/** Tile options: smoothed + snow included */
const RADAR_OPTIONS = '1_1'
const TILE_SIZE = 256

interface RainViewerFrame {
  time: number
  path: string
}

interface RainViewerResponse {
  version: string
  generated: number
  host: string
  radar: {
    past: RainViewerFrame[]
    nowcast: RainViewerFrame[]
  }
}

let currentLayer: Cesium.ImageryLayer | null = null
let currentHost = 'https://tilecache.rainviewer.com'
let currentPath = ''
let lastApiFetch = 0
const API_REFRESH_INTERVAL = 5 * 60 * 1000 // Refresh available frames every 5 min

/**
 * Fetch the latest radar frame info from RainViewer API.
 * Returns the most recent radar path, or null on failure.
 */
async function fetchLatestRadarPath(): Promise<{ host: string; path: string } | null> {
  try {
    const res = await fetch(RAINVIEWER_API, { signal: AbortSignal.timeout(10000) })
    if (!res.ok) {
      console.warn(`[WeatherOverlay] RainViewer API returned ${res.status}`)
      return null
    }

    const data: RainViewerResponse = await res.json()

    // Use the most recent past frame (last confirmed radar scan)
    const pastFrames = data.radar?.past
    if (!pastFrames || pastFrames.length === 0) {
      console.warn('[WeatherOverlay] No radar frames available')
      return null
    }

    const latest = pastFrames[pastFrames.length - 1]
    return { host: data.host || currentHost, path: latest.path }
  } catch (err) {
    console.warn('[WeatherOverlay] Failed to fetch RainViewer API:', err)
    return null
  }
}

/**
 * Add/show the radar precipitation overlay on the globe.
 * Fetches the latest frame from RainViewer if needed.
 */
export async function showWeatherOverlay(): Promise<boolean> {
  const viewer = getViewer()
  if (!viewer || viewer.isDestroyed()) return false

  // Fetch latest radar timestamp if stale or first load
  const now = Date.now()
  if (!currentPath || now - lastApiFetch > API_REFRESH_INTERVAL) {
    const result = await fetchLatestRadarPath()
    if (result) {
      currentHost = result.host
      currentPath = result.path
      lastApiFetch = now
    } else if (!currentPath) {
      // No cached path and API failed - can't show anything
      console.warn('[WeatherOverlay] Cannot show overlay: no radar data available')
      return false
    }
    // If we have a cached path but API failed, use the cached one
  }

  // Remove existing layer before adding new one
  if (currentLayer) {
    removeCurrentLayer(viewer)
  }

  try {
    // RainViewer tile URL pattern
    const tileUrl = `${currentHost}${currentPath}/${TILE_SIZE}/{z}/{x}/{y}/${RADAR_COLOR}/${RADAR_OPTIONS}.png`

    const provider = new Cesium.UrlTemplateImageryProvider({
      url: tileUrl,
      credit: new Cesium.Credit('RainViewer', false),
      minimumLevel: 1,
      maximumLevel: 12,
      tileWidth: TILE_SIZE,
      tileHeight: TILE_SIZE
    })

    // Add above the base map but below entity billboards
    const layers = viewer.imageryLayers
    const insertIndex = Math.min(1, layers.length)
    currentLayer = layers.addImageryProvider(provider, insertIndex)

    // Semi-transparent so the base map shows through
    currentLayer.alpha = 0.65

    console.log(`[WeatherOverlay] Radar overlay enabled (frame: ${currentPath})`)
    return true
  } catch (err) {
    console.error('[WeatherOverlay] Failed to create overlay:', err)
    return false
  }
}

/**
 * Remove/hide the radar overlay from the globe.
 */
export function hideWeatherOverlay(): void {
  const viewer = getViewer()
  if (!viewer || viewer.isDestroyed()) return
  removeCurrentLayer(viewer)
  console.log('[WeatherOverlay] Overlay disabled')
}

function removeCurrentLayer(viewer: Cesium.Viewer): void {
  if (!currentLayer) return
  try {
    viewer.imageryLayers.remove(currentLayer, true)
  } catch {
    // Layer may have already been removed
  }
  currentLayer = null
}

/**
 * Check if the weather overlay is currently active.
 */
export function isWeatherOverlayActive(): boolean {
  return currentLayer !== null
}

/**
 * Toggle visibility of the weather overlay.
 */
export function setWeatherOverlayVisible(visible: boolean): void {
  if (visible) {
    showWeatherOverlay()
  } else {
    hideWeatherOverlay()
  }
}
