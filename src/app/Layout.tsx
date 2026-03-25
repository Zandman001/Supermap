import { type Component, createSignal, Show, For } from 'solid-js'
import Titlebar from '../ui/toolbar/Titlebar'
import LayerPanel from '../ui/panels/LayerPanel'
import DetailPanel from '../ui/panels/DetailPanel'
import TimelineBar from '../ui/timeline/TimelineBar'
import StatusBar from '../ui/toolbar/StatusBar'
import GlobeView from '../globe/GlobeView'
import SettingsModal from '../ui/settings/SettingsModal'
import FloatingCard from '../ui/components/FloatingCard'
import CameraViewer from '../ui/components/CameraViewer'
import IntelFeed from '../ui/components/IntelFeed'
import { appStore } from '../store/app.store'
import styles from './Layout.module.css'

const Layout: Component = () => {
  const [leftCollapsed, setLeftCollapsed] = createSignal(false)
  const [rightCollapsed, setRightCollapsed] = createSignal(true)

  const layoutClass = () => {
    const classes = [styles.layout]
    if (leftCollapsed()) classes.push(styles['left-collapsed'])
    if (rightCollapsed()) classes.push(styles['right-collapsed'])
    return classes.join(' ')
  }

  return (
    <div class={layoutClass()}>
      <Titlebar />
      <LayerPanel
        collapsed={leftCollapsed()}
        onToggle={() => setLeftCollapsed(p => !p)}
      />
      <GlobeView />
      <IntelFeed />
      <DetailPanel
        collapsed={rightCollapsed()}
        onToggle={() => setRightCollapsed(p => !p)}
      />
      <TimelineBar />
      <StatusBar />

      <Show when={appStore.settingsOpen()}>
        <SettingsModal />
      </Show>

      <For each={appStore.floatingCards()}>
        {(card) => <FloatingCard card={card} />}
      </For>

      <Show when={appStore.fullscreenCamera()}>
        <CameraViewer />
      </Show>
    </div>
  )
}

export default Layout
