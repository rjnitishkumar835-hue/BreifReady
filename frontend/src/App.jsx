import { useState } from 'react'
import Sidebar from './components/layout/Sidebar'
import Topbar from './components/layout/Topbar'
import Dashboard from './pages/Dashboard'
import MyBriefs from './pages/MyBriefs'
import Settings from './pages/Settings'
import { NAV_SECTIONS } from './navigation'

export default function App() {
  const [activeId, setActiveId] = useState('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [openProjectId, setOpenProjectId] = useState(null)

  const activeSection = NAV_SECTIONS.find((section) => section.id === activeId)

  const navigate = (id) => {
    setActiveId(id)
    setSidebarOpen(false)
  }

  const openProject = (id) => {
    setOpenProjectId(id)
    setActiveId('dashboard')
    setSidebarOpen(false)
  }

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-800 antialiased">
      <Sidebar
        sections={NAV_SECTIONS}
        activeId={activeId}
        onNavigate={navigate}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="lg:pl-64">
        <Topbar title={activeSection.label} onToggleMenu={() => setSidebarOpen((open) => !open)} />

        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
          {activeId === 'dashboard' && (
            <Dashboard
              onNavigate={navigate}
              openProjectId={openProjectId}
              onProjectHandled={() => setOpenProjectId(null)}
            />
          )}
          {activeId === 'briefs' && <MyBriefs onOpenProject={openProject} onNew={() => navigate('dashboard')} />}
          {activeId === 'settings' && <Settings onBack={() => navigate('dashboard')} />}
        </main>

        <footer className="mx-auto w-full max-w-6xl px-4 pb-8 text-xs text-slate-500 sm:px-6 lg:px-8">
          BriefReady · Team ARCHE · Phase 5 (Requirements intelligence, clarity &amp; export)
        </footer>
      </div>
    </div>
  )
}
