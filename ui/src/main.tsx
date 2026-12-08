import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import App from './App.tsx'
import { initTheme } from './theme'
import { pauseLoopsWhileUnfocused } from './idleLoops'
import { registerServiceWorker } from './pwa'

initTheme()
pauseLoopsWhileUnfocused()
registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
