/* @refresh reload */
console.log('[VANTAGE] index.tsx loading')
import './styles/fonts.css'
import './styles/tokens.css'
import './styles/reset.css'

import { render } from 'solid-js/web'
import App from './app/App'

console.log('[VANTAGE] imports complete, mounting app')

const root = document.getElementById('root')

if (!root) {
  throw new Error('Root element not found')
}

render(() => <App />, root)
console.log('[VANTAGE] app mounted')
