import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  FileBarChart, Loader, Sparkles, List, Calendar, Users, Target, AlertCircle, CheckSquare
} from 'lucide-react'
import { getDocuments, summarizeDocument } from '../services/api'
import { useAppContext } from '../context/useAppContext'

const summaryTypes = [
  { value: 'executive', label: 'Executive Summary' },
  { value: 'short', label: 'Short Summary' },
  { value: 'detailed', label: 'Detailed Summary' },
  { value: 'key_points', label: 'Key Points' },
]

export default function Summarize() {
  const { sessionVersion, showToast } = useAppContext()
  const [docs, setDocs] = useState([])
  const [selectedDoc, setSelectedDoc] = useState('')
  const [summaryType, setSummaryType] = useState('detailed')
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let active = true
    getDocuments({ page_size: 100, status: 'processed' })
      .then((r) => {
        if (active) setDocs(r.data.documents || [])
      })
      .catch(() => {
        if (active) setDocs([])
      })
    return () => { active = false }
  }, [sessionVersion])

  const handleSummarize = async () => {
    if (!selectedDoc) return
    setLoading(true)
    setError(null)
    try {
      const r = await summarizeDocument({ document_id: selectedDoc, summary_type: summaryType })
      setResult(r.data)
    } catch (err) {
      const msg = err.message || 'Summarization failed.'
      setError(msg)
      showToast(msg, 'error')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Document Summary</h1>
          <p>Generate structured summaries, key points, entities, dates, and conclusions</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 22 }}>
        <div className="summarize-controls">
          <div>
            <label htmlFor="sum-doc" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>
              Select Processed Document
            </label>
            <select
              id="sum-doc"
              className="input"
              value={selectedDoc}
              onChange={(e) => setSelectedDoc(e.target.value)}
            >
              <option value="">Choose a document ({docs.length} ready)...</option>
              {docs.map((d) => (
                <option key={d.id} value={d.id}>{d.original_filename}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sum-type" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>
              Summary Format
            </label>
            <select
              id="sum-type"
              className="input"
              value={summaryType}
              onChange={(e) => setSummaryType(e.target.value)}
            >
              {summaryTypes.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSummarize}
            disabled={!selectedDoc || loading}
          >
            {loading ? <><Loader size={15} className="animate-spin" /> Summarizing...</> : <><Sparkles size={15} /> Summarize</>}
          </button>
        </div>
      </div>

      {error && (
        <div className="alert-banner error">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        </div>
      )}

      {result && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <FileBarChart size={18} style={{ color: 'var(--accent)' }} />
              <h3 style={{ fontSize: 16, fontWeight: 600 }}>
                {result.document_name} — {summaryTypes.find((t) => t.value === result.summary_type)?.label || result.summary_type}
              </h3>
            </div>
            <div style={{ fontSize: 14, lineHeight: 1.75, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
              {result.summary}
            </div>
          </div>

          {result.key_points?.length > 0 && (
            <div className="card">
              <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                <List size={15} /> Key Points
              </h3>
              {result.key_points.map((p, i) => (
                <div key={i} style={{ fontSize: 14, color: 'var(--text-secondary)', padding: '5px 0', display: 'flex', gap: 8 }}>
                  <Target size={14} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 4 }} />
                  <span>{p}</span>
                </div>
              ))}
            </div>
          )}

          <div className="split-grid">
            {result.entities?.length > 0 && (
              <div className="card">
                <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Users size={14} /> Entities
                </h3>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {result.entities.map((e, i) => <span key={i} className="badge badge-info">{e}</span>)}
                </div>
              </div>
            )}

            {result.important_dates?.length > 0 && (
              <div className="card">
                <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Calendar size={14} /> Important Dates
                </h3>
                {result.important_dates.map((d, i) => (
                  <div key={i} style={{ fontSize: 13.5, color: 'var(--text-secondary)', padding: '3px 0' }}>• {d}</div>
                ))}
              </div>
            )}
          </div>

          {result.conclusions?.length > 0 && (
            <div className="card">
              <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>Conclusions</h3>
              {result.conclusions.map((c, i) => (
                <div key={i} style={{ fontSize: 13.5, color: 'var(--text-secondary)', padding: '3px 0' }}>• {c}</div>
              ))}
            </div>
          )}

          {result.action_items?.length > 0 && (
            <div className="card">
              <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <CheckSquare size={14} /> Action Items
              </h3>
              {result.action_items.map((a, i) => (
                <div key={i} style={{ fontSize: 13.5, color: 'var(--text-secondary)', padding: '3px 0' }}>• {a}</div>
              ))}
            </div>
          )}

          {result.citations?.length > 0 && (
            <div className="card">
              <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>Source Pages</h3>
              {result.citations.map((c, idx) => (
                <Link key={idx} to={`/documents/${c.document_id}?page=${c.page_number || 1}`} className="citation-card">
                  <div className="citation-label">{c.document_name} · Page {c.page_number || 'N/A'}</div>
                  <div className="citation-text">{c.content}</div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
