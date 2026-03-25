/**
 * CameraViewer - Fullscreen camera overlay.
 * Opens when the user clicks the expand button on a camera floating card.
 *
 * - Mapillary: embeds the interactive Mapillary viewer via iframe (360 look-around for panos)
 * - Webcams/Traffic cams: shows the image/video at full resolution
 * - ESC or click outside to close
 */

import { type Component, Show, createSignal, onMount, onCleanup } from 'solid-js'
import { appStore } from '../../store/app.store'
import styles from './CameraViewer.module.css'

const CameraViewer: Component = () => {
  const state = () => appStore.fullscreenCamera()

  const close = () => appStore.closeFullscreenCamera()

  // Image loading state
  const [imgLoaded, setImgLoaded] = createSignal(false)
  const [imgError, setImgError] = createSignal(false)

  // ESC to close
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close()
  }

  onMount(() => document.addEventListener('keydown', onKeyDown))
  onCleanup(() => document.removeEventListener('keydown', onKeyDown))

  const entity = () => state()?.entity
  const layerId = () => state()?.layerId

  /** Best static image URL */
  const imageUrl = (): string | undefined => {
    const m = entity()?.metadata ?? {}
    return (m.previewUrl ?? m.thumbnailUrl ?? m.imageUrl) as string | undefined
  }

  /** Video URL (traffic cams) */
  const videoUrl = (): string | undefined => {
    return entity()?.metadata?.videoUrl as string | undefined
  }

  /** Mapillary interactive embed URL */
  const mapillaryEmbedUrl = (): string | undefined => {
    if (layerId() !== 'mapillary') return undefined
    const imageId = entity()?.metadata?.imageId as string | undefined
    if (!imageId) return undefined
    return `https://www.mapillary.com/embed?image_key=${imageId}`
  }

  /** Source label for header badge */
  const sourceLabel = (): string => {
    const lid = layerId()
    if (lid === 'webcams') return 'WEBCAM'
    if (lid === 'mapillary') return 'MAPILLARY'
    if (lid === 'traffic-cams') return (entity()?.metadata?.source as string)?.toUpperCase() ?? 'TRAFFIC'
    return 'CAMERA'
  }

  /** Formatted coordinates for overlay */
  const coordsText = (): string => {
    const e = entity()
    if (!e) return ''
    return `${e.position.lat.toFixed(4)}\u00B0 ${e.position.lon.toFixed(4)}\u00B0`
  }

  return (
    <Show when={state()}>
      <div class={styles.overlay} onClick={close} onKeyDown={(e) => { if (e.key === 'Escape') close() }}>
        <div class={styles.viewer} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {/* Header bar */}
          <div class={styles.header}>
            <span class={styles.sourceBadge}>{sourceLabel()}</span>
            <div class={styles.headerInfo}>
              <span class={styles.title}>{entity()?.label}</span>
              <Show when={entity()?.sublabel}>
                <span class={styles.subtitle}>{entity()?.sublabel}</span>
              </Show>
            </div>
            <div class={styles.headerActions}>
              <Show when={entity()?.metadata?.viewerUrl}>
                <a
                  class={styles.headerAction}
                  href={String(entity()?.metadata?.viewerUrl ?? '')}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open in Browser
                </a>
              </Show>
              <Show when={entity()?.metadata?.timelapseUrl}>
                <a
                  class={styles.headerAction}
                  href={String(entity()?.metadata?.timelapseUrl ?? '')}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Timelapse
                </a>
              </Show>
              <button type="button" class={styles.closeBtn} onClick={close} title="Close (ESC)">
                {'\u00D7'}
              </button>
            </div>
          </div>

          {/* Content */}
          <div class={styles.content}>
            {/* Mapillary interactive viewer (iframe) */}
            <Show when={mapillaryEmbedUrl()}>
              <iframe
                class={styles.mapillaryEmbed}
                src={mapillaryEmbedUrl()}
                allow="fullscreen"
                title="Mapillary Street View"
              />
            </Show>

            {/* Video player (traffic cams with video feed) */}
            <Show when={!mapillaryEmbedUrl() && videoUrl()}>
              <video
                class={styles.fullVideo}
                src={videoUrl()}
                poster={imageUrl()}
                autoplay
                loop
                muted
                controls
                playsinline
              />
            </Show>

            {/* Static image (webcams, traffic cams without video) */}
            <Show when={!mapillaryEmbedUrl() && !videoUrl() && imageUrl()}>
              {/* Loading */}
              <Show when={!imgLoaded() && !imgError()}>
                <div class={styles.loadingState}>
                  <div class={styles.loadingDot} />
                  <span class={styles.loadingText}>Acquiring Feed</span>
                </div>
              </Show>

              {/* Error */}
              <Show when={imgError()}>
                <div class={styles.errorState}>
                  <span class={styles.errorIcon}>{'///'}</span>
                  <span class={styles.errorText}>No Signal</span>
                </div>
              </Show>

              <img
                class={styles.fullImage}
                src={imageUrl()}
                alt={entity()?.label ?? 'Camera'}
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgError(true)}
                style={{ display: imgLoaded() ? 'block' : 'none' }}
              />
            </Show>

            {/* No content available */}
            <Show when={!mapillaryEmbedUrl() && !videoUrl() && !imageUrl()}>
              <div class={styles.errorState}>
                <span class={styles.errorIcon}>{'///'}</span>
                <span class={styles.errorText}>No Feed Available</span>
              </div>
            </Show>

            {/* Coords overlay */}
            <div class={styles.coordsOverlay}>{coordsText()}</div>
          </div>
        </div>
      </div>
    </Show>
  )
}

export default CameraViewer
