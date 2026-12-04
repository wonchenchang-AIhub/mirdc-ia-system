import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { restoredPagesPath } from './lib/pagesRoute.js'

const restored = restoredPagesPath(window.location.href)
if (restored) window.history.replaceState(null, '', restored)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
