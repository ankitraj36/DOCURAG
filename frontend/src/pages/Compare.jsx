import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { GitCompare, FileText, Loader, Sparkles, AlertCircle, BookOpen } from 'lucide-react'
import { compareDocuments, getDocuments } from '../services/api'
import { useAppContext } from '../context/useAppContext'

export default function Compare() {
  const { sessionVersion, showToast } = useAppContext()
  const [docs, setDocs] = useState([])
  const [selected, setSelected] = useState([])
  const [query, setQuery] = useState('')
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

  const toggleSelect = (id) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleCompare = async (e) => {
    e?.preventDefault()
    if (selected.length < 2) return
    setLoading(true)
    setError(null)
    try {
      const r = await compareDocuments({
        document_ids: selected,
        query: query.trim() || undefined,
      })
      setResult(r.data)
    } catch (err) {
      const msg = err.message || 'Comparison failed. Please try again.'
      setError(msg)
      showToast(msg, 'error')
    } finally {
      setLoading(false)
    }
  }

  const tableColumns = result?.comparison_table
    ? Array.from(
        new Set(
          Object.values(result.comparison_table).flatMap((obj) => Object.keys(obj || {}))
        )
      )
    : []

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Document Comparison</h1>
          <p>Select two or more processed documents in this session for side-by-side analysis</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>
          Select Processed Documents ({selected.length} selected)
        </h3>
        {docs.length === 0 ? (
          <div style={{ color: 'var(--text-tertiary)', fontSize: 14 }}>
            No processed documents available yet. <Link to="/upload" style={{ textDecoration: 'underline' }}>Upload documents</Link> first.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 8 }}>
            {docs.map((doc) => {
              const isChecked = selected.includes(doc.id)
              return (
                <label
                  key={doc.id}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px',
                    background: isChecked ? 'var(--bg-secondary)' : 'var(--bg-primary)',
                    border: `1px solid ${isChecked ? 'var(--primary)' : 'var(--border)'}`,
                    borderRadius: 8, cursor: 'pointer', fontSize: 13.5
                  }}
                >
                  <input type="checkbox" checked={isChecked} onChange={() => toggleSelect(doc.id)} />
                  <FileText size={15} style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {doc.original_filename}
                  </span>
                </label>
              )
            })}
          </div>
        )}
      </div>

      <form onSubmit={handleCompare} className="card" style={{ marginBottom: 22 }}>
        <label htmlFor="compare-focus" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>
          Comparison Focus (optional)
        </label>
        <input
          id="compare-focus"
          className="input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="e.g., Compare methodologies, datasets, and reported metrics"
        />
        <button
          type="submit"
          className="btn btn-primary"
          style={{ marginTop: 12 }}
          disabled={selected.length < 2 || loading}
        >
          {loading ? <><Loader size={15} className="animate-spin" /> Comparing...</> : <><GitCompare size={15} /> Compare Documents</>}
        </button>
      </form>

      {error && (
        <div className="alert-banner error">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        </div>
      )}

      {result && (
        <div className="card" style={{ borderLeft: '3px solid var(--accent)' }}>
          <h3 style={{ fontSize: 16, fontWeight: 600, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={16} style={{ color: 'var(--accent)' }} /> Comparison Analysis
          </h3>
          <div style={{ fontSize: 14, lineHeight: 1.75, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
            {result.summary}
          </div>

          {result.comparison_table && Object.keys(result.comparison_table).length > 0 && (
            <div className="table-container" style={{ marginTop: 18 }}>
              <table>
                <thead>
                  <tr>
                    <th>Document</th>
                    {tableColumns.map((col) => (
                      <th key={col}>{col.replace(/_/g, ' ')}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(result.comparison_table).map(([name, data]) => (
                    <tr key={name}>
                      <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{name}</td>
                      {tableColumns.map((col) => (
                        <td key={col} style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                          {String(data?.[col] ?? '—')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {result.citations && result.citations.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-tertiary)', marginBottom: 6 }}>
                <BookOpen size={12} style={{ display: 'inline', verticalAlign: -2, marginRight: 4 }} /> Referenced Excerpts
              </div>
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
