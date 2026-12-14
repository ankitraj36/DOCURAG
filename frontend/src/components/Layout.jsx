import { useState } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import {
  LayoutDashboard, FileText, Upload, MessageSquare, Search,
  Image, GitCompare, FileBarChart, BarChart3, Settings,
  BookOpen, Plus, Menu, X, CheckCircle, AlertCircle, Info
} from 'lucide-react'
import { useAppContext } from '../context/useAppContext'

const navItems = [
  {
    label: 'Workspace',
    items: [
      { to: '/dashboard', icon: LayoutDashboard, text: 'Dashboard' },
      { to: '/documents', icon: FileText, text: 'Documents' },
      { to: '/upload', icon: Upload, text: 'Upload' },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      { to: '/chat', icon: MessageSquare, text: 'AI Chat' },
      { to: '/search', icon: Search, text: 'Search' },
      { to: '/image-analysis', icon: Image, text: 'Image Analysis' },
      { to: '/compare', icon: GitCompare, text: 'Compare' },
      { to: '/summarize', icon: FileBarChart, text: 'Summarize' },
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/evaluation', icon: BarChart3, text: 'Evaluation' },
      { to: '/settings', icon: Settings, text: 'Settings' },
    ],
  },
]

export default function Layout() {
  const {
    sessions,
    activeSessionId,
    sessionVersion,
    switchSession,
    createSession,
    toasts,
    dismissToast,
  } = useAppContext()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [creatingSession, setCreatingSession] = useState(false)
  const [newSessionName, setNewSessionName] = useState('')

  const handleCreateSession = (e) => {
    e.preventDefault()
    createSession(newSessionName)
    setNewSessionName('')
    setCreatingSession(false)
  }

  return (
    <div className="app-layout">
      {/* Mobile Header */}
      <header className="mobile-header">
        <button
          type="button"
          className="btn btn-icon btn-ghost"
          aria-label="Open navigation menu"
          onClick={() => setMobileOpen(true)}
        >
          <Menu size={20} />
        </button>
        <Link to="/" className="mobile-brand">
          <BookOpen size={18} />
          <span>DocuRAG</span>
        </Link>
        <div className="mobile-session-tag">
          {sessions.find((s) => s.id === activeSessionId)?.name || 'Workspace'}
        </div>
      </header>

      {/* Mobile Overlay */}
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside className={`sidebar${mobileOpen ? ' open' : ''}`}>
        <div className="sidebar-logo">
          <Link to="/" className="sidebar-brand-link" onClick={() => setMobileOpen(false)}>
            <div className="sidebar-logo-icon">
              <BookOpen size={17} />
            </div>
            <div>
              <h1>DocuRAG</h1>
              <div className="sidebar-subtitle">PDF Parsing &amp; Rendering</div>
            </div>
          </Link>
          <button
            type="button"
            className="btn btn-icon btn-ghost mobile-close-btn"
            aria-label="Close navigation menu"
            onClick={() => setMobileOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        {/* Session Switcher */}
        <div className="sidebar-session-box">
          <div className="sidebar-session-header">
            <span>Document Session</span>
            <button
              type="button"
              className="btn-text-action"
              onClick={() => setCreatingSession((v) => !v)}
              title="Create new isolated document session"
            >
              <Plus size={13} /> New
            </button>
          </div>
          <select
            className="input session-select"
            aria-label="Active document session"
            value={activeSessionId}
            onChange={(e) => {
              switchSession(e.target.value)
              setMobileOpen(false)
            }}
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {creatingSession && (
            <form onSubmit={handleCreateSession} className="new-session-form">
              <input
                className="input"
                value={newSessionName}
                onChange={(e) => setNewSessionName(e.target.value)}
                placeholder="Session name..."
                autoFocus
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Create
              </button>
            </form>
          )}
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          {navItems.map((section) => (
            <div key={section.label}>
              <div className="sidebar-section-label">{section.label}</div>
              {section.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
                >
                  <item.icon size={18} />
                  <span>{item.text}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          DocuRAG v1.0 · Session Isolated
        </div>
      </aside>

      {/* Main Content */}
      <main className="main-content">
        <div className="page-container">
          <Outlet key={`${activeSessionId}_${sessionVersion}`} />
        </div>
      </main>

      {/* Global Toasts */}
      {toasts.length > 0 && (
        <div className="toast-container" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast toast-${t.type}`}>
              {t.type === 'success' && <CheckCircle size={16} />}
              {t.type === 'error' && <AlertCircle size={16} />}
              {t.type === 'info' && <Info size={16} />}
              <span style={{ flex: 1 }}>{t.message}</span>
              <button
                type="button"
                className="toast-close"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(t.id)}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
