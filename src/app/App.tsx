import { type Component, onMount, onCleanup } from 'solid-js'
import Layout from './Layout'
import { initDataBridge, syncLayerToggles } from '../data/data-bridge'

const App: Component = () => {
  let cleanupBridge: (() => void) | undefined

  onMount(() => {
    cleanupBridge = initDataBridge()
    syncLayerToggles()
  })

  onCleanup(() => {
    cleanupBridge?.()
  })

  return <Layout />
}

export default App
