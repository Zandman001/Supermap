import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { LayerManager } from '../src/data/core/layer-manager'
import type { GeoBounds, TimelineMode } from '../src/data/core/types'
import { IPC_CHANNELS } from '../src/data/core/types'
import type { AircraftInfo } from '../src/data/core/types'
import { initDatabase, closeDatabase } from '../src/data/cache/database'
import { SettingsStore } from '../src/data/cache/settings-store'
import { HistoryStore } from '../src/data/cache/history-store'
import { TimeMachine } from './time-machine'
import { FlightLayer } from '../src/data/sources/opensky'
import { MilitaryFlightLayer } from '../src/data/sources/military'
import { SatelliteLayer } from '../src/data/sources/celestrak'
import { EarthquakeLayer } from '../src/data/sources/usgs'
import { ShipLayer } from '../src/data/sources/ais'
import { WeatherLayer } from '../src/data/sources/weather'
import { WildfireLayer } from '../src/data/sources/firms'
import { AirQualityLayer } from '../src/data/sources/waqi'
import { LightningLayer } from '../src/data/sources/lightning'
import { ISSLayer } from '../src/data/sources/iss'
import { WebcamLayer } from '../src/data/sources/webcams'
import { MapillaryLayer } from '../src/data/sources/mapillary'
import { TrafficCamLayer } from '../src/data/sources/traffic-cams'

let mainWindow: BrowserWindow | null = null
let layerManager: LayerManager | null = null
let settingsStore: SettingsStore | null = null
let historyStore: HistoryStore | null = null
let timeMachine: TimeMachine | null = null

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1024,
    minHeight: 700,
    frame: false,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 12, y: 12 },
    backgroundColor: '#050505',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      webgl: true,
      webSecurity: false, // Allow cross-origin tile loading from map tile servers
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  win.on('ready-to-show', () => {
    win.show()
    // Always open devtools during development
    if (is.dev) {
      win.webContents.openDevTools({ mode: 'detach' })
    }
  })

  // Capture renderer console output for debugging
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    const prefix = ['LOG', 'WARN', 'ERR', 'DBG'][level] ?? 'LOG'
    console.log(`[RENDERER:${prefix}] ${message} (${sourceId}:${line})`)
  })

  win.on('closed', () => {
    mainWindow = null
  })

  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    console.log('Loading renderer URL:', process.env['ELECTRON_RENDERER_URL'])
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    const filePath = join(__dirname, '../renderer/index.html')
    console.log('Loading renderer file:', filePath)
    win.loadFile(filePath)
  }

  // Log when page finishes loading
  win.webContents.on('did-finish-load', () => {
    console.log('Renderer page finished loading')
  })

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error('Renderer FAILED to load:', errorCode, errorDescription)
  })

  return win
}

// ── Send data to renderer ──

function sendToRenderer(channel: string, data: unknown): void {
  mainWindow?.webContents.send(channel, data)
}

// ── Aircraft Metadata Lookup (adsbdb.com) ──

const aircraftCache = new Map<string, AircraftInfo | null>()
const aircraftPending = new Map<string, Promise<AircraftInfo | null>>()

async function lookupAircraft(icao24: string): Promise<AircraftInfo | null> {
  const key = icao24.toLowerCase().trim()
  if (!key) return null

  // Return cached result
  if (aircraftCache.has(key)) return aircraftCache.get(key)!

  // Deduplicate concurrent requests for the same ICAO24
  if (aircraftPending.has(key)) return aircraftPending.get(key)!

  const promise = (async (): Promise<AircraftInfo | null> => {
    try {
      const res = await fetch(`https://api.adsbdb.com/v0/aircraft/${key}`, {
        headers: { 'Accept': 'application/json' },
        signal: AbortSignal.timeout(8000)
      })

      if (!res.ok) {
        // 404 = unknown aircraft, cache as null to avoid re-fetching
        aircraftCache.set(key, null)
        return null
      }

      const data = await res.json() as {
        response?: {
          aircraft?: {
            type?: string
            manufacturer?: string
            icao_type?: string
            registered_owner?: string
            registered_owner_operator_flag_code?: string
            registration?: string
          }
        }
      }

      const ac = data.response?.aircraft
      if (!ac) {
        aircraftCache.set(key, null)
        return null
      }

      const info: AircraftInfo = {
        type: ac.icao_type ?? ac.type ?? null,
        manufacturer: ac.manufacturer ?? null,
        model: ac.type ?? null,
        registration: ac.registration ?? null,
        owner: ac.registered_owner ?? null,
        operatorFlagCode: ac.registered_owner_operator_flag_code ?? null
      }

      aircraftCache.set(key, info)
      return info
    } catch (err) {
      console.warn(`[aircraft-lookup] Failed for ${key}:`, (err as Error).message)
      // Don't cache errors — allow retry
      return null
    } finally {
      aircraftPending.delete(key)
    }
  })()

  aircraftPending.set(key, promise)
  return promise
}

// ── IPC Handlers ──

function setupIPC(): void {
  // Window controls
  ipcMain.on(IPC_CHANNELS.WINDOW_MINIMIZE, () => mainWindow?.minimize())
  ipcMain.on(IPC_CHANNELS.WINDOW_MAXIMIZE, () => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize()
    } else {
      mainWindow?.maximize()
    }
  })
  ipcMain.on(IPC_CHANNELS.WINDOW_CLOSE, () => mainWindow?.close())

  // Settings (backed by SQLite)
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => {
    return settingsStore?.getAll() ?? {}
  })

  ipcMain.handle(IPC_CHANNELS.SETTINGS_SET, (_event, key: string, value: unknown) => {
    settingsStore?.set(key, value)
  })

  // Layer control
  ipcMain.on(IPC_CHANNELS.LAYER_ENABLE, (_event, layerId: string) => {
    layerManager?.enable(layerId)
  })

  ipcMain.on(IPC_CHANNELS.LAYER_DISABLE, (_event, layerId: string) => {
    layerManager?.disable(layerId)
  })

  ipcMain.handle(IPC_CHANNELS.LAYER_LIST, () => {
    return layerManager?.getLayerConfigs() ?? []
  })

  ipcMain.on(IPC_CHANNELS.SET_VIEWPORT, (_event, bounds: GeoBounds) => {
    layerManager?.setViewport(bounds)
  })

  // Aircraft metadata lookup
  ipcMain.handle(IPC_CHANNELS.AIRCRAFT_LOOKUP, (_event, icao24: string) => {
    return lookupAircraft(icao24)
  })

  // Timeline / Time Machine
  ipcMain.on(IPC_CHANNELS.TIMELINE_SET_MODE, (_event, mode: TimelineMode) => {
    timeMachine?.setMode(mode)
  })

  ipcMain.on(IPC_CHANNELS.TIMELINE_SEEK, (_event, timestamp: number) => {
    timeMachine?.seek(timestamp)
  })

  ipcMain.on(IPC_CHANNELS.TIMELINE_PLAY, () => {
    timeMachine?.play()
  })

  ipcMain.on(IPC_CHANNELS.TIMELINE_PAUSE, () => {
    timeMachine?.pause()
  })

  ipcMain.on(IPC_CHANNELS.TIMELINE_SET_SPEED, (_event, speed: number) => {
    timeMachine?.setSpeed(speed)
  })

  ipcMain.on(IPC_CHANNELS.TIMELINE_STEP, (_event, direction: 'forward' | 'backward') => {
    timeMachine?.step(direction)
  })
}

// ── Initialize Data Pipeline ──

function setupDataPipeline(): void {
  // Initialize database
  const db = initDatabase()
  settingsStore = new SettingsStore(db)
  historyStore = new HistoryStore(db)

  // Initialize layer manager
  layerManager = new LayerManager(sendToRenderer)

  // Wire history recording: LayerManager records entities every 60s per layer
  layerManager.setRecorder(
    (entities) => historyStore!.record(entities),
    60_000
  )

  // Register data sources
  layerManager.register(new FlightLayer())
  layerManager.register(new MilitaryFlightLayer())
  layerManager.register(new SatelliteLayer(['stations', 'visual']))
  layerManager.register(new EarthquakeLayer('2.5-day'))
  layerManager.register(new ShipLayer(() => {
    // Read API key from settings at fetch-time so it picks up runtime changes
    return settingsStore?.get('datalastic.apiKey') as string | null ?? null
  }))

  // Phase 3: Environmental layers
  layerManager.register(new WeatherLayer()) // No API key needed (uses RainViewer)
  layerManager.register(new WildfireLayer())
  layerManager.register(new AirQualityLayer(() => {
    return settingsStore?.get('waqi.apiKey') as string | null ?? null
  }))
  layerManager.register(new LightningLayer())

  // Phase 5: Observation layers
  layerManager.register(new ISSLayer())
  layerManager.register(new WebcamLayer(() => {
    return settingsStore?.get('windy.apiKey') as string | null ?? null
  }))
  layerManager.register(new MapillaryLayer(() => {
    return settingsStore?.get('mapillary.token') as string | null ?? null
  }))
  layerManager.register(new TrafficCamLayer(() => {
    return settingsStore?.get('trafikverket.apiKey') as string | null ?? null
  }))

  // Initialize Time Machine
  timeMachine = new TimeMachine(historyStore, layerManager, sendToRenderer)

  // Prune old history on startup (keep 7 days)
  const pruned = historyStore.prune(7)
  if (pruned > 0) {
    console.log(`Pruned ${pruned} old history records`)
  }

  console.log('Data pipeline initialized')
}

// ── App Lifecycle ──

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.vantage.app')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  setupIPC()
  setupDataPipeline()
  mainWindow = createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  timeMachine?.destroy()
  layerManager?.destroy()
  closeDatabase()
})
