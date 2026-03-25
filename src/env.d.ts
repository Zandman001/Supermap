/// <reference types="vite/client" />

declare module '*.module.css' {
  const classes: { readonly [key: string]: string }
  export default classes
}

declare module '*.css' {
  const css: string
  export default css
}

// CesiumJS CESIUM_BASE_URL defined by vite config
declare const CESIUM_BASE_URL: string

// Vantage API exposed via preload
interface Window {
  api?: {
    minimize: () => void
    maximize: () => void
    close: () => void
    onDataUpdate: (callback: (data: import('./data/core/types').DataMessage) => void) => () => void
    onLayerStatus: (callback: (data: import('./data/core/types').DataMessage) => void) => () => void
    enableLayer: (layerId: string) => void
    disableLayer: (layerId: string) => void
    getLayerList: () => Promise<import('./data/core/types').DataLayerConfig[]>
    setViewport: (bounds: import('./data/core/types').GeoBounds) => void
    getSettings: () => Promise<Record<string, unknown>>
    setSetting: (key: string, value: unknown) => Promise<void>
    lookupAircraft: (icao24: string) => Promise<import('./data/core/types').AircraftInfo | null>
    // Timeline
    onTimelineState: (callback: (state: import('./data/core/types').TimelineState) => void) => () => void
    timelineSetMode: (mode: import('./data/core/types').TimelineMode) => void
    timelineSeek: (timestamp: number) => void
    timelinePlay: () => void
    timelinePause: () => void
    timelineSetSpeed: (speed: number) => void
    timelineStep: (direction: 'forward' | 'backward') => void
  }
}
