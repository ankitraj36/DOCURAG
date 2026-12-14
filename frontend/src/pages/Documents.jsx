import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  FileText, Search, MessageSquare, Trash2, RefreshCw,
  Eye, Plus, CheckCircle, Clock, AlertCircle, Loader
} from 'lucide-react'
import { deleteDocument, getDocuments, reprocessDocument } from '../services/api'
import { useAppContext } from '../context/useAppContext'

const statusIcon = {
  processed: <CheckCircle size={13} style={{ color: 'var(--success)' }} />,
  processing: <Loader size={13} className="animate-spin" style={{ color: 'var(--warning)' }} />,
  pending: <Clock size={13} style={{ color: 'var(--text-tertiary)' }} />,
  failed: <AlertCircle size={13} style={{ color: 'var(--error)' }} />,
}

const filters = ['All', 'PDF', 'DOCX', 'PPTX', 'TXT', 'Images', 'Processed', 'Processing', 'Pending', 'Failed']

function buildFilterParams(filter, searchTerm) {
  const params = { page: 1, page_size: 50 }
  if (['PDF', 'DOCX', 'PPTX', 'TXT', 'Images'].includes(filter)) {
    params.file_type = filter.toLowerCase()
  }
  if (['Processed', 'Processing', 'Pending', 'Failed'].includes(filter)) {
    params.status = filter.toLowerCase()
  }
  if (searchTerm && searchTerm.trim()) {
    params.search = searchTerm.trim()
  }
  return params
}

export default function Documents() {
  const { sessionVersion, showToast } = useAppContext()
  const [docs, setDocs] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [activeFilter, setActiveFilter] = useState('All')
  const [searchTerm, setSearchTerm] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)
  const [busyId, setBusyId] = useState(null)

  const refreshDocs = useCallback(async (filter = activeFilter, query = searchTerm) => {
    try {
      const r = await getDocuments(buildFilterParams(filter, query))
      setDocs(r.data.documents || [])
      setTotal(r.data.total || 0)
      setError(null)
    } catch (err) {
      setError(err.message || 'Failed to load documents')
    } finally {
      setLoading(false)
    }
  }, [activeFilter, searchTerm])

  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      getDocuments(buildFilterParams(activeFilter, searchTerm))
        .then((r) => {
          if (!active) return
          setDocs(r.data.documents || [])
          setTotal(r.data.total || 0)
          setError(null)
        })
        .catch((err) => {
          if (!active) return
          setError(err.message || 'Failed to load documents')
          setDocs([])
          setTotal(0)
        })
        .finally(() => {
          if (active) setLoading(false)
        })
    }, searchTerm ? 220 : 0)

    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [activeFilter, searchTerm, sessionVersion])

  // Auto-poll while any document is still pending or processing
  useEffect(() => {
    const hasActive = docs.some((d) => d.status === 'pending' || d.status === 'processing')
    if (!hasActive) return undefined
    const interval = setInterval(() => {
      refreshDocs(activeFilter, searchTerm)
    }, 2500)
    return () => clearInterval(interval)
  }, [docs, activeFilter, searchTerm, refreshDocs])

  const handleFilterClick = (f) => {
    setLoading(true)
    setActiveFilter(f)
  }

  const handleDelete = async (id) => {
    setBusyId(id)
    try {
      await deleteDocument(id)
      showToast('Document deleted', 'success')
      setConfirmDeleteId(null)
      await refreshDocs(activeFilter, searchTerm)
    } catch (err) {
      showToast(err.message || 'Failed to delete document', 'error')
    } finally {
      setBusyId(null)
    }
  }

  const handleReprocess = async (id) => {
    setBusyId(id)
    try {
      await reprocessDocument(id)
      showToast('Document queued for reprocessing', 'info')
      await refreshDocs(activeFilter, searchTerm)
    } catch (err) {
      showToast(err.message || 'Failed to reprocess document', 'error')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Document Library</h1>
          <p>{total} {total === 1 ? 'document' : 'documents'} in current session</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setLoading(true)
              refreshDocs(activeFilter, searchTerm)
            }}
          >
            <RefreshCw size={15} /> Refresh
          </button>
          <Link to="/upload" className="btn btn-primary"><Plus size={16} /> Upload</Link>
        </div>
      </div>

      {error && (
        <div className="alert-banner error">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => refreshDocs()}>Retry</button>
        </div>
      )}

      {/* Search & Filter Controls */}
      <div style={{ marginBottom: 14 }}>
        <div className="search-bar" style={{ maxWidth: 420 }}>
          <Search size={16} className="search-bar-icon" />
          <input
            className="input"
            style={{ paddingRight: 16 }}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter documents by filename..."
            aria-label="Filter documents by filename"
          />
        </div>
      </div>

      <div className="filter-tabs" role="tablist" aria-label="Document filters">
        {filters.map((f) => (
          <button
            key={f}
            type="button"
            className={`filter-tab${activeFilter === f ? ' active' : ''}`}
            onClick={() => handleFilterClick(f)}
          >
            {f}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="doc-grid">
          {[1, 2, 3, 4].map((i) => <div key={i} className="skeleton skeleton-card" style={{ height: 170 }} />)}
        </div>
      ) : docs.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon"><FileText size={28} /></div>
          <h3>No matching documents</h3>
          <p>
            {activeFilter === 'All' && !searchTerm
              ? 'Upload your first PDF, DOCX, PPTX, TXT, or image to get started.'
              : 'Try clearing the filename filter or switching filter tabs.'}
          </p>
          <Link to="/upload" className="btn btn-primary"><Plus size={16} /> Upload Document</Link>
        </div>
      ) : (
        <div className="doc-grid">
          {docs.map((doc) => (
            <div className="doc-card" key={doc.id}>
              <div className="doc-card-header">
                <div className="doc-card-title">
                  <FileText size={16} style={{ flexShrink: 0 }} />
                  <span title={doc.original_filename}>{doc.original_filename}</span>
                </div>
                <span className={`file-badge ${doc.file_type}`}>{doc.file_type}</span>
              </div>

              <div className="doc-card-meta">
                <span className="doc-meta-item">{statusIcon[doc.status]} {doc.status}</span>
                <span className="doc-meta-item">{doc.num_pages} pages</span>
                <span className="doc-meta-item">{doc.num_words.toLocaleString()} words</span>
                {doc.num_tables > 0 && <span className="doc-meta-item">{doc.num_tables} tables</span>}
                {doc.num_images > 0 && <span className="doc-meta-item">{doc.num_images} images</span>}
                <span className="doc-meta-item">{doc.num_chunks} chunks</span>
              </div>

              {doc.ocr_applied && (
                <span className="badge badge-info" style={{ marginTop: 8 }}>OCR Applied</span>
              )}

              {doc.status === 'failed' && doc.error_message && (
                <div style={{
                  marginTop: 10, padding: '8px 10px', borderRadius: 'var(--radius-sm)',
                  background: 'var(--error-bg)', color: 'var(--error)', fontSize: 12
                }}>
                  {doc.error_message}
                </div>
              )}

              <div className="doc-card-actions">
                <Link to={`/documents/${doc.id}`} className="btn btn-sm btn-secondary">
                  <Eye size={14} /> View
                </Link>
                <Link to={`/search?doc=${doc.id}`} className="btn btn-sm btn-ghost">
                  <Search size={14} /> Search
                </Link>
                <Link to={`/chat?doc=${doc.id}`} className="btn btn-sm btn-ghost">
                  <MessageSquare size={14} /> Ask
                </Link>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  title="Reprocess document"
                  disabled={busyId === doc.id}
                  onClick={() => handleReprocess(doc.id)}
                >
                  <RefreshCw size={14} className={busyId === doc.id ? 'animate-spin' : ''} />
                </button>
                {confirmDeleteId === doc.id ? (
                  <div style={{ display: 'flex', gap: 4, marginLeft: 'auto' }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={busyId === doc.id}
                      onClick={() => handleDelete(doc.id)}
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    style={{ marginLeft: 'auto' }}
                    title="Delete document"
                    aria-label={`Delete ${doc.original_filename}`}
                    onClick={() => setConfirmDeleteId(doc.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
