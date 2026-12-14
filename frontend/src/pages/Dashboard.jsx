import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  FileText, Layers, Hash, MessageSquare, Search,
  Clock, Upload, ArrowRight, TrendingUp, AlertCircle, RefreshCw
} from 'lucide-react'
import { getAnalytics, getDocuments } from '../services/api'
import { useAppContext } from '../context/useAppContext'

export default function Dashboard() {
  const { activeSession, sessionVersion } = useAppContext()
  const [data, setData] = useState(null)
  const [recentDocs, setRecentDocs] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const loadDashboard = async () => {
    setLoading(true)
    setError(null)
    try {
      const [analyticsRes, docsRes] = await Promise.all([
        getAnalytics(),
        getDocuments({ page: 1, page_size: 5 }),
      ])
      setData(analyticsRes.data)
      setRecentDocs(docsRes.data.documents || [])
    } catch (err) {
      setError(err.message || 'Unable to connect to the backend service.')
      setData({
        total_documents: 0, total_pages: 0, total_chunks: 0,
        total_questions: 0, total_searches: 0, avg_response_time_ms: 0,
        documents_by_type: {}, questions_over_time: [], most_searched_documents: []
      })
      setRecentDocs([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    Promise.all([getAnalytics(), getDocuments({ page: 1, page_size: 5 })])
      .then(([analyticsRes, docsRes]) => {
        if (!active) return
        setData(analyticsRes.data)
        setRecentDocs(docsRes.data.documents || [])
        setError(null)
      })
      .catch((err) => {
        if (!active) return
        setError(err.message || 'Unable to connect to the backend service.')
        setData({
          total_documents: 0, total_pages: 0, total_chunks: 0,
          total_questions: 0, total_searches: 0, avg_response_time_ms: 0,
          documents_by_type: {}, questions_over_time: [], most_searched_documents: []
        })
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [sessionVersion])

  const stats = data ? [
    { icon: FileText, label: 'Documents', value: data.total_documents },
    { icon: Layers, label: 'Pages Processed', value: data.total_pages },
    { icon: Hash, label: 'Chunks Indexed', value: data.total_chunks },
    { icon: MessageSquare, label: 'Questions Asked', value: data.total_questions },
    { icon: Search, label: 'Searches Run', value: data.total_searches },
    { icon: Clock, label: 'Avg Response', value: `${Math.round(data.avg_response_time_ms)}ms`, accent: true },
  ] : []

  const quickActions = [
    { to: '/upload', icon: Upload, label: 'Upload Documents', desc: 'Add PDFs, Office files, or scanned images' },
    { to: '/chat', icon: MessageSquare, label: 'Ask AI', desc: 'Query documents with page-level citations' },
    { to: '/search', icon: Search, label: 'Hybrid Search', desc: 'Search with BM25 + FAISS reranking' },
    { to: '/evaluation', icon: TrendingUp, label: 'RAG Evaluation', desc: 'Inspect precision, recall, and faithfulness' },
  ]

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Dashboard</h1>
          <p>Active session: <strong>{activeSession?.name}</strong></p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={loadDashboard} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {error && (
        <div className="alert-banner error">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
          <button type="button" className="btn btn-sm btn-secondary" onClick={loadDashboard}>Retry</button>
        </div>
      )}

      {loading ? (
        <div className="stats-grid">
          {[1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="skeleton skeleton-card" style={{ height: 84 }} />)}
        </div>
      ) : (
        <div className="stats-grid">
          {stats.map((s) => (
            <div className="stat-card" key={s.label}>
              <div className={`stat-icon${s.accent ? ' accent' : ''}`}><s.icon size={19} /></div>
              <div className="stat-content">
                <h3>{s.value}</h3>
                <p>{s.label}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 14 }}>Quick Actions</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14, marginBottom: 28 }}>
        {quickActions.map((a) => (
          <Link
            to={a.to}
            key={a.to}
            className="card"
            style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 16 }}
          >
            <div className="stat-icon"><a.icon size={18} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 14.5 }}>{a.label}</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{a.desc}</div>
            </div>
            <ArrowRight size={16} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
          </Link>
        ))}
      </div>

      <div className="split-grid">
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h3 style={{ fontSize: 15, fontWeight: 600 }}>Recent Documents</h3>
            <Link to="/documents" style={{ fontSize: 13, fontWeight: 500, color: 'var(--accent)' }}>View all</Link>
          </div>
          {recentDocs.length === 0 ? (
            <p style={{ fontSize: 13.5, color: 'var(--text-tertiary)' }}>
              No documents in this session yet. <Link to="/upload" style={{ textDecoration: 'underline' }}>Upload a PDF</Link> to get started.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {recentDocs.map((doc) => (
                <Link
                  key={doc.id}
                  to={`/documents/${doc.id}`}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                    padding: '9px 12px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)',
                    background: 'var(--bg-primary)'
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13.5, fontWeight: 500 }}>
                    {doc.original_filename}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    <span className={`file-badge ${doc.file_type}`}>{doc.file_type}</span>
                    <span className="badge badge-neutral">{doc.status}</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 14 }}>Documents by Type</h3>
          {data && Object.keys(data.documents_by_type).length > 0 ? (
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {Object.entries(data.documents_by_type).map(([type, count]) => (
                <div
                  key={type}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
                    borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg-primary)'
                  }}
                >
                  <span className={`file-badge ${type}`}>{type}</span>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>{count}</span>
                </div>
              ))}
            </div>
          ) : (
            <p style={{ fontSize: 13.5, color: 'var(--text-tertiary)' }}>
              File type breakdown appears after uploading documents.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
