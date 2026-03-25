import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { DataMessage, DataLayerConfig, GeoBounds, AircraftInfo, TimelineState, TimelineMode } from '../src/data/core/types'

// ── API exposed to renderer ──
const api = {
  // Window controls
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),

  // Data pipeline
  onDataUpdate: (callback: (data: DataMessage) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: DataMessage) => callback(data)
    ipcRenderer.on('data:update', handler)
    return () => ipcRenderer.removeListener('data:update', handler)
  },

  onLayerStatus: (callback: (data: DataMessage) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: DataMessage) => callback(data)
    ipcRenderer.on('layer:status', handler)
    return () => ipcRenderer.removeListener('layer:status', handler)
  },

  // Layer control
  enableLayer: (layerId: string) => ipcRenderer.send('layer:enable', layerId),
  disableLayer: (layerId: string) => ipcRenderer.send('layer:disable', layerId),
  getLayerList: (): Promise<DataLayerConfig[]> => ipcRenderer.invoke('layer:list'),
  setViewport: (bounds: GeoBounds) => ipcRenderer.send('viewport:set', bounds),

  // Settings
  getSettings: (): Promise<Record<string, unknown>> => ipcRenderer.invoke('settings:get'),
  setSetting: (key: string, value: unknown) => ipcRenderer.invoke('settings:set', key, value),

  // Aircraft metadata lookup (adsbdb.com, cached in main process)
  lookupAircraft: (icao24: string): Promise<AircraftInfo | null> =>
    ipcRenderer.invoke('aircraft:lookup', icao24),

  // Timeline / Time Machine
  onTimelineState: (callback: (state: TimelineState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, msg: { state: TimelineState }) => callback(msg.state)
    ipcRenderer.on('timeline:state', handler)
    return () => ipcRenderer.removeListener('timeline:state', handler)
  },
  timelineSetMode: (mode: TimelineMode) => ipcRenderer.send('timeline:setMode', mode),
  timelineSeek: (timestamp: number) => ipcRenderer.send('timeline:seek', timestamp),
  timelinePlay: () => ipcRenderer.send('timeline:play'),
  timelinePause: () => ipcRenderer.send('timeline:pause'),
  timelineSetSpeed: (speed: number) => ipcRenderer.send('timeline:setSpeed', speed),
  timelineStep: (direction: 'forward' | 'backward') => ipcRenderer.send('timeline:step', direction)
}

export type VantageAPI = typeof api

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore
  window.electron = electronAPI
  // @ts-ignore
  window.api = api
}
