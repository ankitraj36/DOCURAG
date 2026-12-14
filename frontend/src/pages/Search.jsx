import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Search as SearchIcon, FileText, Clock, Loader, AlertCircle, ChevronRight } from 'lucide-react'
import { getDocuments, searchDocuments } from '../services/api'
import { useAppContext } from '../context/useAppContext'

export default function Search() {
  const [searchParams, setSearchParams] = useSearchParams()
  const { sessionVersion, showToast } = useAppContext()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [searchTime, setSearchTime] = useState(0)
  const [docs, setDocs] = useState([])
  const selectedDocId = searchParams.get('doc') || ''
  const [contentType, setContentType] = useState('')
  const [useHybrid, setUseHybrid] = useState(true)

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

  const handleSearch = async (e) => {
    e?.preventDefault()
    if (!query.trim()) {
      showToast('Enter a search query first', 'info')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const r = await searchDocuments({
        query: query.trim(),
        document_ids: selectedDocId ? [selectedDocId] : undefined,
        content_types: contentType ? [contentType] : undefined,
        top_k: 20,
        use_hybrid: useHybrid,
      })
      setResults(r.data.results || [])
      setSearchTime(r.data.search_time_ms || 0)
    } catch (err) {
      setError(err.message || 'Search failed. Please verify backend connection.')
      setResults([])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Search Documents</h1>
          <p>BM25 keyword + FAISS semantic retrieval with Reciprocal Rank Fusion</p>
        </div>
      </div>

      <form onSubmit={handleSearch} className="card" style={{ marginBottom: 20 }}>
        <div className="search-bar" style={{ marginBottom: 14 }}>
          <SearchIcon size={17} className="search-bar-icon" />
          <input
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search across your uploaded documents..."
            aria-label="Search query"
          />
          <button type="submit" className="btn btn-primary btn-sm search-bar-btn" disabled={loading}>
            {loading ? <Loader size={14} className="animate-spin" /> : 'Search'}
          </button>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="input"
            aria-label="Filter by document"
            style={{ width: 'auto', minWidth: 190, flex: '1 1 200px', padding: '7px 10px', fontSize: 13 }}
            value={selectedDocId}
            onChange={(e) => {
              const val = e.target.value
              if (val) setSearchParams({ doc: val })
              else setSearchParams({})
            }}
          >
            <option value="">All documents ({docs.length})</option>
            {docs.map((d) => (
              <option key={d.id} value={d.id}>{d.original_filename}</option>
            ))}
          </select>

          <select
            className="input"
            aria-label="Filter by content type"
            style={{ width: 'auto', minWidth: 140, padding: '7px 10px', fontSize: 13 }}
            value={contentType}
            onChange={(e) => setContentType(e.target.value)}
          >
            <option value="">All content types</option>
            <option value="text">Text &amp; OCR</option>
            <option value="table">Tables</option>
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={useHybrid}
              onChange={(e) => setUseHybrid(e.target.checked)}
            />
            Hybrid (BM25 + FAISS + RRF)
          </label>
        </div>
      </form>

      {error && (
        <div className="alert-banner error">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        </div>
      )}

      {results !== null && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <span style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
              {results.length} {results.length === 1 ? 'result' : 'results'} found
            </span>
            <span style={{ fontSize: 12.5, color: 'var(--text-tertiary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Clock size={12} /> {searchTime}ms
            </span>
          </div>

          {results.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon"><SearchIcon size={26} /></div>
              <h3>No matching passages found</h3>
              <p>Try different keywords, disable content-type filtering, or upload processed documents.</p>
            </div>
          ) : (
            results.map((r, i) => (
              <Link
                key={`${r.document_id}_${r.chunk_id}_${i}`}
                to={`/documents/${r.document_id}?page=${r.page_number || 1}`}
                className="search-result"
                style={{ display: 'block' }}
              >
                <div className="search-result-header">
                  <div className="search-result-title">
                    <FileText size={15} />
                    <span>{r.document_name}</span>
                    {r.page_number && <span className="badge badge-neutral">Page {r.page_number}</span>}
                    {r.section && <span className="badge badge-info">{r.section}</span>}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className={`file-badge ${r.content_type}`}>{r.content_type}</span>
                    <span style={{ fontSize: 12, color: 'var(--text-tertiary)', fontVariantNumeric: 'tabular-nums' }}>
                      Score: {r.score.toFixed(4)}
                    </span>
                    <ChevronRight size={14} style={{ color: 'var(--text-tertiary)' }} />
                  </div>
                </div>
                <div className="search-result-content">
                  {r.content.slice(0, 420)}
                  {r.content.length > 420 && '...'}
                </div>
                {r.highlights && r.highlights.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    {r.highlights.map((h, j) => (
                      <div
                        key={j}
                        style={{
                          fontSize: 12.5, color: 'var(--text-secondary)', padding: '4px 10px',
                          borderLeft: '2px solid var(--accent)', marginTop: 4, background: 'var(--bg-primary)',
                          borderRadius: '0 4px 4px 0'
                        }}
                      >
                        ...{h}...
                      </div>
                    ))}
                  </div>
                )}
              </Link>
            ))
          )}
        </div>
      )}
    </div>
  )
}
