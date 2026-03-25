import {
  type Component,
  onMount,
  onCleanup,
  createSignal,
  createEffect
} from 'solid-js'
import * as Cesium from 'cesium'
import styles from './GlobeView.module.css'
import { initViewer, destroyViewer, getViewer, applyIonToken } from './viewer'
import { setBaseMap } from './basemaps'
import { getEntityAtScreenPosition } from './entities/entity-renderer'
import { getEntityById } from '../data/data-bridge'
import { appStore } from '../store/app.store'

const GlobeView: Component = () => {
  let containerRef: HTMLDivElement | undefined
  const [loading, setLoading] = createSignal(true)
  let clickHandler: Cesium.ScreenSpaceEventHandler | undefined
  let tiltCleanup: (() => void) | undefined

  onMount(async () => {
    if (!containerRef) return

    try {
      // Load settings to check for Ion token
      let ionToken: string | undefined
      try {
        const settings = await window.api?.getSettings()
        if (settings) {
          appStore.setSettings(settings)
          ionToken = settings['cesium.ionToken'] as string | undefined
        }
      } catch (e) {
        console.log('Could not load settings:', e)
      }

      await initViewer(containerRef, { ionToken })
      setLoading(false)

      const viewer = getViewer()
      if (!viewer || !viewer.scene) return

      // Track camera state on every frame
      let lastViewportSend = 0
      const VIEWPORT_SEND_INTERVAL = 2000 // Send viewport bounds every 2s max

      viewer.scene.postRender.addEventListener(() => {
        if (viewer.isDestroyed()) return
        const cam = viewer.camera

        // Heading for compass
        appStore.setCameraHeading((cam.heading * 180) / Math.PI)

        // Coordinates at screen center
        const ray = cam.getPickRay(
          new Cesium.Cartesian2(
            viewer.canvas.clientWidth / 2,
            viewer.canvas.clientHeight / 2
          )
        )
        if (ray) {
          const pos = viewer.scene.globe.pick(ray, viewer.scene)
          if (pos) {
            const carto = Cesium.Cartographic.fromCartesian(pos)
            appStore.setCameraCoords({
              lat: Cesium.Math.toDegrees(carto.latitude),
              lon: Cesium.Math.toDegrees(carto.longitude)
            })
          }
        }

        // Camera altitude
        const height = cam.positionCartographic.height
        if (height > 1_000_000) {
          appStore.setCameraAltitude(`${(height / 1000).toFixed(0)} km`)
        } else if (height > 1000) {
          appStore.setCameraAltitude(`${(height / 1000).toFixed(1)} km`)
        } else {
          appStore.setCameraAltitude(`${height.toFixed(0)} m`)
        }

        // Send viewport bounds to main process (throttled)
        const now = Date.now()
        if (now - lastViewportSend > VIEWPORT_SEND_INTERVAL) {
          lastViewportSend = now
          try {
            const rect = viewer.camera.computeViewRectangle(
              viewer.scene.globe.ellipsoid
            )
            if (rect) {
              window.api?.setViewport({
                north: Cesium.Math.toDegrees(rect.north),
                south: Cesium.Math.toDegrees(rect.south),
                east: Cesium.Math.toDegrees(rect.east),
                west: Cesium.Math.toDegrees(rect.west),
                cameraHeight: height
              })
            }
          } catch {
            // computeViewRectangle can fail at extreme zoom levels
          }
        }
      })

      // Click handler for entity picking -> floating cards
      clickHandler = new Cesium.ScreenSpaceEventHandler(viewer.canvas)

      clickHandler.setInputAction((click: { position: Cesium.Cartesian2 }) => {
        const picked = getEntityAtScreenPosition(click.position.x, click.position.y)
        if (!picked) return

        const entity = getEntityById(picked.entityId)
        if (!entity) return

        // Open card at click position, offset slightly so it doesn't cover the entity
        const cardX = Math.min(click.position.x + 16, window.innerWidth - 320)
        const cardY = Math.max(click.position.y - 40, 0)
        appStore.openCard(picked.entityId, picked.layerId, entity, cardX, cardY)
      }, Cesium.ScreenSpaceEventType.LEFT_CLICK)

      // ── Double-tap-and-drag tilt gesture ──
      // Two taps within 300ms / 25px → hold and drag to control heading (horizontal) and pitch (vertical)
      {
        const canvas = viewer.canvas
        const controller = viewer.scene.screenSpaceCameraController

        const DOUBLE_TAP_TIME = 300   // ms between taps
        const DOUBLE_TAP_DIST = 25    // px proximity
        const SENSITIVITY = 0.003     // rad/px
        const PITCH_MIN = -Math.PI / 2 + 0.02  // just above straight-down
        const PITCH_MAX = -0.02                  // just below horizon

        let lastDownTime = 0
        let lastDownX = 0
        let lastDownY = 0

        let tiltActive = false
        let startHeading = 0
        let startPitch = 0
        let originX = 0
        let originY = 0

        const onPointerDown = (e: PointerEvent) => {
          const now = performance.now()
          const dx = e.clientX - lastDownX
          const dy = e.clientY - lastDownY
          const dist = Math.sqrt(dx * dx + dy * dy)
          const dt = now - lastDownTime

          if (dt < DOUBLE_TAP_TIME && dist < DOUBLE_TAP_DIST) {
            // Second tap detected — enter tilt mode
            tiltActive = true
            controller.enableInputs = false
            const v = getViewer()
            startHeading = v ? v.camera.heading : 0
            startPitch = v ? v.camera.pitch : -Math.PI / 4
            originX = e.clientX
            originY = e.clientY
            canvas.style.cursor = 'grabbing'
            canvas.setPointerCapture(e.pointerId)
            e.preventDefault()

            // Reset so a third tap doesn't re-trigger
            lastDownTime = 0
          } else {
            lastDownTime = now
            lastDownX = e.clientX
            lastDownY = e.clientY
          }
        }

        const onPointerMove = (e: PointerEvent) => {
          if (!tiltActive || !viewer || viewer.isDestroyed()) return

          const dx = e.clientX - originX
          const dy = e.clientY - originY

          const newHeading = startHeading + dx * SENSITIVITY
          const newPitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, startPitch - dy * SENSITIVITY))

          viewer.camera.setView({
            orientation: {
              heading: newHeading,
              pitch: newPitch,
              roll: 0
            }
          })
        }

        const exitTilt = (e: PointerEvent) => {
          if (!tiltActive) return
          tiltActive = false
          controller.enableInputs = true
          canvas.style.cursor = ''
          try { canvas.releasePointerCapture(e.pointerId) } catch { /* may already be released */ }
        }

        canvas.addEventListener('pointerdown', onPointerDown)
        canvas.addEventListener('pointermove', onPointerMove)
        canvas.addEventListener('pointerup', exitTilt)
        canvas.addEventListener('pointercancel', exitTilt)

        tiltCleanup = () => {
          canvas.removeEventListener('pointerdown', onPointerDown)
          canvas.removeEventListener('pointermove', onPointerMove)
          canvas.removeEventListener('pointerup', exitTilt)
          canvas.removeEventListener('pointercancel', exitTilt)
          if (tiltActive) {
            tiltActive = false
            controller.enableInputs = true
            canvas.style.cursor = ''
          }
        }
      }
    } catch (err) {
      console.error('Failed to initialize CesiumJS viewer:', err)
      setLoading(false)
    }
  })

  // React to base map changes
  createEffect(() => {
    const mapId = appStore.activeBaseMap()
    const viewer = getViewer()
    if (viewer && !loading()) {
      setBaseMap(viewer, mapId)
    }
  })

  // React to Ion token changes from settings
  createEffect(() => {
    const token = appStore.getSetting<string>('cesium.ionToken')
    if (token && !loading()) {
      applyIonToken(token)
    }
  })

  onCleanup(() => {
    clickHandler?.destroy()
    tiltCleanup?.()
    destroyViewer()
  })

  const resetNorth = () => {
    const viewer = getViewer()
    if (viewer) {
      viewer.camera.flyTo({
        destination: viewer.camera.positionWC,
        orientation: {
          heading: 0,
          pitch: viewer.camera.pitch,
          roll: 0
        },
        duration: 0.5
      })
    }
  }

  return (
    <div class={styles.container}>
      <div ref={containerRef} class={styles.cesiumContainer} />

      <div class={styles.overlay}>
        {/* HUD scan lines + vignette */}
        <div class={styles.scanLines} />
        <div class={styles.vignette} />

        {/* HUD corner brackets */}
        <div class={`${styles.hudCorner} ${styles.topLeft}`} />
        <div class={`${styles.hudCorner} ${styles.topRight}`} />
        <div class={`${styles.hudCorner} ${styles.bottomLeft}`} />
        <div class={`${styles.hudCorner} ${styles.bottomRight}`} />

        {/* SVG targeting reticle */}
        <svg class={styles.reticle} viewBox="0 0 60 60" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          {/* Crosshair lines with center gap */}
          <line x1="0" y1="30" x2="23" y2="30" stroke="white" stroke-width="0.8" />
          <line x1="37" y1="30" x2="60" y2="30" stroke="white" stroke-width="0.8" />
          <line x1="30" y1="0" x2="30" y2="23" stroke="white" stroke-width="0.8" />
          <line x1="30" y1="37" x2="30" y2="60" stroke="white" stroke-width="0.8" />
          {/* Tick marks at ends */}
          <line x1="0" y1="28" x2="0" y2="32" stroke="white" stroke-width="0.8" opacity="0.5" />
          <line x1="60" y1="28" x2="60" y2="32" stroke="white" stroke-width="0.8" opacity="0.5" />
          <line x1="28" y1="0" x2="32" y2="0" stroke="white" stroke-width="0.8" opacity="0.5" />
          <line x1="28" y1="60" x2="32" y2="60" stroke="white" stroke-width="0.8" opacity="0.5" />
          {/* Center circle */}
          <circle cx="30" cy="30" r="1.5" stroke="white" stroke-width="0.6" opacity="0.3" />
        </svg>

        {/* Scan sweep line (activates on sensor toggle) */}
        <div class={`${styles.scanSweep}${appStore.hudScanActive() ? ` ${styles.scanActive}` : ''}`} />

        <div class={styles.compass}>
          <button class={styles.compassRing} onClick={resetNorth} title="Reset north" type="button">
            <span
              class={styles.compassNeedle}
              style={{ transform: `rotate(${-appStore.cameraHeading()}deg)` }}
            >
              N
            </span>
          </button>
        </div>

        {loading() && (
          <div class={styles.loadingOverlay}>
            Initializing globe...
          </div>
        )}
      </div>
    </div>
  )
}

export default GlobeView
