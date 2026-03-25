import * as Cesium from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'

declare const CESIUM_BASE_URL: string

let viewer: Cesium.Viewer | null = null
let hasIonToken = false
let googleTileset: Cesium.Cesium3DTileset | null = null
let googleTilesLoading = false
let osmBuildingsTileset: Cesium.Cesium3DTileset | null = null
let osmBuildingsLoading = false
let appliedToken: string | null = null

export interface ViewerOptions {
  ionToken?: string
}

/**
 * Try to create an Ion imagery provider, with multiple asset fallbacks.
 * Returns null if all Ion attempts fail.
 */
async function tryIonImagery(): Promise<Cesium.ImageryProvider | null> {
  // Try Bing Maps Aerial (asset 2) - available on some accounts
  try {
    return await Cesium.IonImageryProvider.fromAssetId(2)
  } catch { /* not available */ }

  // Try Sentinel-2 (asset 3954) - free on most accounts
  try {
    return await Cesium.IonImageryProvider.fromAssetId(3954)
  } catch { /* not available */ }

  return null
}

/**
 * Get a free imagery provider that requires no API key.
 */
function freeImageryProvider(): Cesium.ImageryProvider {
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
 * Initialize the CesiumJS viewer with VANTAGE configuration.
 * Works with or without a Cesium Ion token.
 */
export async function initViewer(
  container: HTMLElement,
  options: ViewerOptions = {}
): Promise<Cesium.Viewer> {
  hasIonToken = !!options.ionToken
  googleTileset = null
  googleTilesLoading = false
  appliedToken = options.ionToken ?? null

  if (options.ionToken) {
    Cesium.Ion.defaultAccessToken = options.ionToken
  }

  const viewerOptions: Cesium.Viewer.ConstructorOptions = {
    animation: false,
    baseLayerPicker: false,
    fullscreenButton: false,
    vrButton: false,
    geocoder: false,
    homeButton: false,
    infoBox: false,
    sceneModePicker: false,
    selectionIndicator: false,
    timeline: false,
    navigationHelpButton: false,
    creditContainer: document.createElement('div'),
    msaaSamples: 4,
    useBrowserRecommendedResolution: true,
    requestRenderMode: false,
    skyBox: new Cesium.SkyBox({
      sources: {
        positiveX: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_px.jpg'),
        negativeX: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_mx.jpg'),
        positiveY: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_py.jpg'),
        negativeY: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_my.jpg'),
        positiveZ: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_pz.jpg'),
        negativeZ: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_mz.jpg')
      }
    }),
    skyAtmosphere: new Cesium.SkyAtmosphere()
  }

  // Terrain only with Ion token
  if (hasIonToken) {
    viewerOptions.terrain = Cesium.Terrain.fromWorldTerrain({
      requestVertexNormals: true,
      requestWaterMask: true
    })
  }

  // Pick the best available imagery
  if (hasIonToken) {
    const ionImagery = await tryIonImagery()
    if (ionImagery) {
      viewerOptions.baseLayer = new Cesium.ImageryLayer(ionImagery)
    } else {
      console.log('No Ion imagery available, using free tiles')
      viewerOptions.baseLayer = new Cesium.ImageryLayer(freeImageryProvider())
    }
  } else {
    viewerOptions.baseLayer = Cesium.ImageryLayer.fromProviderAsync(
      Cesium.TileMapServiceImageryProvider.fromUrl(
        Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII')
      )
    )
  }

  viewer = new Cesium.Viewer(container, viewerOptions)

  // Suppress noisy per-tile error spam
  try { suppressTileErrors(viewer) } catch { /* globe may not be ready yet */ }

  // Atmosphere
  const scene = viewer.scene

  if (scene.skyAtmosphere) {
    scene.skyAtmosphere.hueShift = 0.0
    scene.skyAtmosphere.saturationShift = -0.4
    scene.skyAtmosphere.brightnessShift = -0.2
  }

  if (scene.globe) {
    scene.globe.enableLighting = true
    scene.globe.atmosphereLightIntensity = 8.0
    scene.globe.showGroundAtmosphere = true
    scene.globe.atmosphereBrightnessShift = -0.1
    scene.globe.atmosphereSaturationShift = -0.3
    scene.globe.baseColor = Cesium.Color.fromCssColorString('#0a0a0a')
    scene.globe.undergroundColor = Cesium.Color.fromCssColorString('#050505')
  }

  if (scene.fog) {
    scene.fog.enabled = true
    scene.fog.density = 0.0002
    scene.fog.minimumBrightness = 0.005
  }
  scene.postProcessStages.ambientOcclusion.enabled = false

  // Camera
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(10.0, 25.0, 20000000),
    orientation: {
      heading: Cesium.Math.toRadians(0),
      pitch: Cesium.Math.toRadians(-80),
      roll: 0
    },
    duration: 0
  })

  scene.screenSpaceCameraController.minimumZoomDistance = 100
  scene.screenSpaceCameraController.maximumZoomDistance = 40000000
  scene.screenSpaceCameraController.enableTilt = true
  scene.screenSpaceCameraController.enableLook = true
  scene.screenSpaceCameraController.inertiaZoom = 0.8
  scene.screenSpaceCameraController.inertiaSpin = 0.85
  scene.screenSpaceCameraController.inertiaTranslate = 0.85

  // Google 3D Tiles and OSM Buildings are loaded lazily via setBaseMap('3d-photorealistic')
  // Not loaded here to avoid covering the default base map

  console.log('CesiumJS viewer initialized successfully')
  return viewer
}

/**
 * Apply a Cesium Ion token to a running viewer.
 * Returns true if successfully applied.
 */
export async function applyIonToken(token: string): Promise<boolean> {
  if (!viewer || viewer.isDestroyed()) return false
  // Skip if this exact token is already active
  if (token === appliedToken && hasIonToken) return true

  try {
    Cesium.Ion.defaultAccessToken = token
    hasIonToken = true
    appliedToken = token

    // Test with terrain first
    const terrainProvider = await Cesium.CesiumTerrainProvider.fromIonAssetId(1, {
      requestVertexNormals: true,
      requestWaterMask: true
    })
    viewer.terrainProvider = terrainProvider

    // Try best available imagery
    const ionImagery = await tryIonImagery()
    const layers = viewer.imageryLayers
    if (layers.length > 0) {
      layers.remove(layers.get(0))
    }
    if (ionImagery) {
      layers.addImageryProvider(ionImagery, 0)
    } else {
      layers.addImageryProvider(freeImageryProvider(), 0)
    }

    console.log('Cesium Ion token applied successfully')
    return true
  } catch (err) {
    console.error('Invalid Cesium Ion token:', err)
    hasIonToken = false
    appliedToken = null
    return false
  }
}

/**
 * Suppress the noisy per-tile error console spam from Cesium.
 * Logs a summary once instead of per-tile.
 */
function suppressTileErrors(v: Cesium.Viewer): void {
  let errorCount = 0
  let lastLog = 0

  v.scene.globe.tileFailed.addEventListener((err: any) => {
    errorCount++
    const now = Date.now()
    // Log at most once every 10 seconds
    if (now - lastLog > 10_000) {
      console.warn(`[Globe] ${errorCount} tile load errors (suppressed)`)
      errorCount = 0
      lastLog = now
    }
  })
}

export function hasActiveIonToken(): boolean {
  return hasIonToken
}

/**
 * Load Google Photorealistic 3D Tiles (lazy, first call only).
 * Subsequent calls just toggle visibility.
 */
export async function ensureGoogle3DTiles(): Promise<Cesium.Cesium3DTileset | null> {
  if (!viewer || viewer.isDestroyed() || !hasIonToken) return null

  // Already loaded - just return it
  if (googleTileset) return googleTileset

  // Prevent concurrent loads
  if (googleTilesLoading) return null
  googleTilesLoading = true

  try {
    const tileset = await Cesium.Cesium3DTileset.fromIonAssetId(2275207)
    tileset.show = false // Start hidden, caller decides visibility
    viewer.scene.primitives.add(tileset)
    googleTileset = tileset
    console.log('Google Photorealistic 3D Tiles loaded')
    return tileset
  } catch (err) {
    console.warn('Could not load Google 3D Tiles:', err)
    return null
  } finally {
    googleTilesLoading = false
  }
}

/**
 * Show or hide Google 3D Tiles. Loads them lazily on first show.
 */
export async function setGoogle3DTilesVisible(visible: boolean): Promise<void> {
  if (visible) {
    const tileset = await ensureGoogle3DTiles()
    if (tileset) tileset.show = true
  } else if (googleTileset) {
    googleTileset.show = false
  }
}

// ── OSM Buildings ──

/**
 * Load Cesium OSM Buildings (lazy, first call only).
 * These are untextured extruded building footprints - clean geometry, no imagery.
 */
export async function ensureOsmBuildings(): Promise<Cesium.Cesium3DTileset | null> {
  if (!viewer || viewer.isDestroyed() || !hasIonToken) return null

  if (osmBuildingsTileset) return osmBuildingsTileset
  if (osmBuildingsLoading) return null
  osmBuildingsLoading = true

  try {
    const tileset = await Cesium.createOsmBuildingsAsync()
    tileset.show = false
    // Clean light style on Positron base: warm gray with height-based depth
    tileset.style = new Cesium.Cesium3DTileStyle({
      color: {
        conditions: [
          ['${feature["cesium#estimatedHeight"]} > 200', 'color("#8888a0")'],
          ['${feature["cesium#estimatedHeight"]} > 100', 'color("#9898b0")'],
          ['${feature["cesium#estimatedHeight"]} > 50', 'color("#a8a8bc")'],
          ['${feature["cesium#estimatedHeight"]} > 20', 'color("#b8b8c8")'],
          ['true', 'color("#c4c4d0")']
        ]
      }
    })
    viewer.scene.primitives.add(tileset)
    osmBuildingsTileset = tileset
    console.log('OSM Buildings loaded')
    return tileset
  } catch (err) {
    console.warn('Could not load OSM Buildings:', err)
    return null
  } finally {
    osmBuildingsLoading = false
  }
}

/**
 * Show or hide OSM Buildings. Loads them lazily on first show.
 */
export async function setOsmBuildingsVisible(visible: boolean): Promise<void> {
  if (visible) {
    const tileset = await ensureOsmBuildings()
    if (tileset) tileset.show = true
  } else if (osmBuildingsTileset) {
    osmBuildingsTileset.show = false
  }
}

export function getViewer(): Cesium.Viewer | null {
  return viewer
}

export function destroyViewer(): void {
  if (viewer && !viewer.isDestroyed()) {
    viewer.destroy()
  }
  viewer = null
  hasIonToken = false
  googleTileset = null
  googleTilesLoading = false
  osmBuildingsTileset = null
  osmBuildingsLoading = false
  appliedToken = null
}

export function flyTo(
  lon: number,
  lat: number,
  alt: number = 1000000,
  duration: number = 2
): void {
  if (!viewer) return
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
    orientation: {
      heading: 0,
      pitch: Cesium.Math.toRadians(-60),
      roll: 0
    },
    duration
  })
}
