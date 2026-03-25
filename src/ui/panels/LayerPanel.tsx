import { type Component, createSignal, For, Show } from 'solid-js'
import { appStore, type BaseMapId } from '../../store/app.store'
import styles from './LayerPanel.module.css'

interface LayerDef {
  id: string
  name: string
  color: string
}

interface LayerCategory {
  id: string
  name: string
  layers: LayerDef[]
}

const layerCategories: LayerCategory[] = [
  {
    id: 'tracking',
    name: 'TRACKING',
    layers: [
      { id: 'flights', name: 'Civilian Aviation', color: 'var(--color-flight)' },
      { id: 'military', name: 'Military Aviation', color: 'var(--color-military)' },
      { id: 'ships', name: 'Maritime AIS', color: 'var(--color-ship)' },
      { id: 'satellites', name: 'Orbital Tracking', color: 'var(--color-satellite)' }
    ]
  },
  {
    id: 'environmental',
    name: 'ENVIRONMENTAL',
    layers: [
      { id: 'weather', name: 'Weather Radar', color: 'var(--color-weather)' },
      { id: 'earthquakes', name: 'Seismic Activity', color: 'var(--color-earthquake)' },
      { id: 'wildfires', name: 'Fire Detection', color: 'var(--color-fire)' },
      { id: 'lightning', name: 'Lightning Network', color: 'var(--color-lightning)' },
      { id: 'air-quality', name: 'Air Quality Index', color: 'var(--color-air-quality)' }
    ]
  },
  {
    id: 'observation',
    name: 'RECON',
    layers: [
      { id: 'iss', name: 'ISS Tracker', color: 'var(--color-iss)' },
      { id: 'webcams', name: 'Webcam Network', color: 'var(--color-webcam)' },
      { id: 'mapillary', name: 'Street Imagery', color: 'var(--color-mapillary)' },
      { id: 'traffic-cams', name: 'Traffic Cameras', color: 'var(--color-traffic-cam)' }
    ]
  },
  {
    id: 'infrastructure',
    name: 'INFRASTRUCTURE',
    layers: [
      { id: 'night-lights', name: 'Night Lights', color: '#FFE082' },
      { id: 'cables', name: 'Submarine Cables', color: 'var(--color-cable)' }
    ]
  },
  {
    id: 'geopolitical',
    name: 'INTEL',
    layers: [
      { id: 'conflicts', name: 'Conflicts', color: 'var(--color-conflict)' },
      { id: 'news', name: 'News Events', color: 'var(--color-news)' }
    ]
  }
]

const baseMaps = [
  { id: '3d-photorealistic', name: '3D Photorealistic' },
  { id: 'satellite', name: 'Satellite' },
  { id: 'dark', name: 'Dark' },
  { id: 'topographic', name: 'Topographic' },
  { id: 'street', name: 'Street Map' }
] as const

interface Props {
  collapsed: boolean
  onToggle: () => void
}

const LayerPanel: Component<Props> = (props) => {
  // Local UI state: which categories are open/closed (accordion)
  const [openCategories, setOpenCategories] = createSignal<Record<string, boolean>>({
    tracking: true,
    environmental: false,
    observation: false,
    infrastructure: false,
    geopolitical: false
  })

  const toggleCategory = (catId: string) => {
    setOpenCategories(prev => ({ ...prev, [catId]: !prev[catId] }))
  }

  return (
    <div class={`${styles.panel} ${props.collapsed ? styles.collapsed : ''}`}>
      <div class={styles.header}>
        <span class={styles.title}>Sensors</span>
        <button class={styles.toggleBtn} onClick={props.onToggle}>
          {props.collapsed ? '\u25B6' : '\u25C0'}
        </button>
      </div>

      <Show when={!props.collapsed}>
        <div class={styles.content}>
          <For each={layerCategories}>
            {(cat) => (
              <div class={styles.category}>
                <div class={styles.categoryHeader} onClick={() => toggleCategory(cat.id)}>
                  <span class={`${styles.categoryIcon} ${openCategories()[cat.id] ? styles.open : ''}`}>
                    &#x25B8;
                  </span>
                  <span class={styles.categoryLabel}>{cat.name}</span>
                </div>
                <Show when={openCategories()[cat.id]}>
                  <div class={styles.layerList}>
                    <For each={cat.layers}>
                      {(layer) => {
                        const isActive = () => appStore.isLayerActive(layer.id)
                        const layerError = () => appStore.getLayerError(layer.id)
                        return (
                          <div
                            class={styles.layerItem}
                            onClick={() => appStore.toggleLayer(layer.id)}
                          >
                            <div
                              class={`${styles.layerDot} ${isActive() ? styles.active : ''}`}
                              style={{
                                color: layer.color,
                                background: isActive() ? layer.color : 'transparent',
                                border: `1.5px solid ${layer.color}`
                              }}
                            />
                            <div class={styles.layerInfo}>
                              <span class={`${styles.layerName} ${isActive() ? styles.active : ''}`}>
                                {layer.name}
                              </span>
                              <Show when={isActive() && layerError()}>
                                <span class={styles.layerError}>{layerError()}</span>
                              </Show>
                            </div>
                            <Show when={isActive() && appStore.getEntityCount(layer.id) > 0}>
                              <span class={styles.layerCount}>{appStore.getEntityCount(layer.id)}</span>
                            </Show>
                          </div>
                        )
                      }}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </For>

          <div class={styles.baseMapSection}>
            <div class={styles.baseMapLabel}>Surface</div>
            <For each={baseMaps}>
              {(bm) => (
                <div
                  class={`${styles.baseMapOption} ${appStore.activeBaseMap() === bm.id ? styles.selected : ''}`}
                  onClick={() => appStore.setActiveBaseMap(bm.id as BaseMapId)}
                >
                  <div class={styles.baseMapRadio} />
                  <span>{bm.name}</span>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  )
}

export default LayerPanel
