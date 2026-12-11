import './lib/apiBridge'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { EvoVirtualPointerProvider } from './components/EvoVirtualPointer'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EvoVirtualPointerProvider>
      <App />
    </EvoVirtualPointerProvider>
  </StrictMode>,
)
