import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Layers, Hash, Image, Table2, MessageSquare,
  Sparkles, Loader, CheckCircle, AlertCircle, ZoomIn, ZoomOut, Download, Eye, FileText
} from 'lucide-react'
import {
  explainPage, fetchDocumentFileBlob, fetchDocumentPageImageUrl, getDocument
} from '../services/api'
import { useAppContext } from '../context/useAppContext'

export default function DocViewer() {
  const { id } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const { showToast } = useAppContext()
  const selectedPage = Math.max(1, Number(searchParams.get('page')) || 1)

  const [doc, setDoc] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [viewMode, setViewMode] = useState('rendered') // rendered | text | tables
  const [zoom, setZoom] = useState(100)
  const [loadedImage, setLoadedImage] = useState({ key: null, url: null })
  const [explanation, setExplanation] = useState(null)
  const [explaining, setExplaining] = useState(false)

  useEffect(() => {
    let active = true
    getDocument(id)
      .then((r) => {
        if (!active) return
        setDoc(r.data)
        setError(null)
      })
      .catch((err) => {
        if (!active) return
        setError(err.message || 'Document not found')
        setDoc(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [id])

  const currentPageObj = doc?.pages?.find((p) => p.page_number === selectedPage) || doc?.pages?.[0] || null
  const imageKey = currentPageObj?.has_page_image ? `${id}_${currentPageObj.page_number}` : null

  // Fetch rendered page PNG securely with session headers
  useEffect(() => {
    let active = true
    let createdUrl = null
    if (!imageKey || !currentPageObj) return undefined

    fetchDocumentPageImageUrl(id, currentPageObj.page_number)
      .then((url) => {
        createdUrl = url
        if (active) setLoadedImage({ key: imageKey, url })
      })
      .catch(() => {
        if (active) setLoadedImage({ key: imageKey, url: null })
      })

    return () => {
      active = false
      if (createdUrl) URL.revokeObjectURL(createdUrl)
    }
  }, [id, imageKey, currentPageObj])

  const pageImageUrl = loadedImage.key === imageKey ? loadedImage.url : null
  const imageLoading = Boolean(imageKey) && loadedImage.key !== imageKey

  const handleExplainPage = async () => {
    if (!currentPageObj) return
    setExplaining(true)
    setExplanation(null)
    try {
      const r = await explainPage({ document_id: id, page_number: currentPageObj.page_number })
      setExplanation(r.data)
    } catch (err) {
      showToast(err.message || 'Failed to explain page', 'error')
      setExplanation({ summary: err.message || 'Could not generate explanation.' })
    } finally {
      setExplaining(false)
    }
  }

  const handleDownloadOriginal = async () => {
    try {
      const blob = await fetchDocumentFileBlob(id)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = doc.original_filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      showToast(err.message || 'Unable to download document', 'error')
    }
  }

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 100 }}>
        <div className="spinner spinner-lg" />
      </div>
    )
  }

  if (!doc) {
    return (
      <div className="empty-state">
        <h3>{error || 'Document not found'}</h3>
        <p>The document may belong to another session or may have been deleted.</p>
        <Link to="/documents" className="btn btn-primary">Back to Library</Link>
      </div>
    )
  }

  const hasRender = Boolean(currentPageObj?.has_page_image)

  return (
    <div>
      {/* Header */}
      <div className="page-header" style={{ alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <Link to="/documents" className="btn btn-icon btn-secondary" aria-label="Back to documents">
            <ArrowLeft size={18} />
          </Link>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: 22, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {doc.original_filename}
            </h1>
            <div style={{ display: 'flex', gap: 14, marginTop: 4, flexWrap: 'wrap' }}>
              <span className="doc-meta-item">
                {doc.status === 'failed'
                  ? <AlertCircle size={13} style={{ color: 'var(--error)' }} />
                  : <CheckCircle size={13} style={{ color: 'var(--success)' }} />}
                {doc.status}
              </span>
              <span className="doc-meta-item"><Layers size={13} /> {doc.num_pages} pages</span>
              <span className="doc-meta-item"><Hash size={13} /> {doc.num_words.toLocaleString()} words</span>
              <span className="doc-meta-item"><Table2 size={13} /> {doc.num_tables} tables</span>
              <span className="doc-meta-item"><Image size={13} /> {doc.num_images} images</span>
              {doc.ocr_applied && <span className="badge badge-info">OCR</span>}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadOriginal}>
            <Download size={14} /> Download
          </button>
          <Link to={`/chat?doc=${id}`} className="btn btn-primary btn-sm">
            <MessageSquare size={14} /> Ask AI
          </Link>
        </div>
      </div>

      {doc.status === 'failed' && doc.error_message && (
        <div className="alert-banner error">
          <span>Processing error: {doc.error_message}</span>
        </div>
      )}

      <div className="doc-viewer-grid">
        {/* Page Navigator */}
        <div className="card" style={{ padding: 12, maxHeight: '72vh', overflowY: 'auto' }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-tertiary)', marginBottom: 8, padding: '0 8px' }}>
            Pages ({doc.pages?.length || 0})
          </div>
          {doc.pages && doc.pages.length > 0 ? (
            doc.pages.map((p) => (
              <button
                key={p.page_number}
                type="button"
                onClick={() => {
                  setSearchParams({ page: String(p.page_number) })
                  setExplanation(null)
                }}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  width: '100%', padding: '8px 10px', textAlign: 'left',
                  background: currentPageObj?.page_number === p.page_number ? 'var(--primary)' : 'transparent',
                  color: currentPageObj?.page_number === p.page_number ? 'var(--text-inverse)' : 'var(--text-secondary)',
                  border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 13,
                  fontFamily: 'var(--font-family)', marginBottom: 2,
                }}
              >
                <span>Page {p.page_number}</span>
                <span style={{ display: 'inline-flex', gap: 4, opacity: 0.8 }}>
                  {p.has_tables && <Table2 size={12} />}
                  {p.has_images && <Image size={12} />}
                </span>
              </button>
            ))
          ) : (
            <div style={{ fontSize: 13, color: 'var(--text-tertiary)', padding: 8 }}>
              No pages available yet.
            </div>
          )}
        </div>

        {/* Content & Heuristic Rendering Area */}
        <div style={{ minWidth: 0 }}>
          <div className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
              <div>
                <h3 style={{ fontSize: 16, fontWeight: 600 }}>
                  Page {currentPageObj?.page_number || selectedPage}
                  {currentPageObj?.section && (
                    <span style={{ fontWeight: 400, color: 'var(--text-tertiary)', marginLeft: 8, fontSize: 13 }}>
                      · {currentPageObj.section}
                    </span>
                  )}
                </h3>
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <div className="filter-tabs" style={{ marginBottom: 0 }}>
                  {hasRender && (
                    <button
                      type="button"
                      className={`filter-tab${viewMode === 'rendered' ? ' active' : ''}`}
                      onClick={() => setViewMode('rendered')}
                    >
                      <Eye size={13} style={{ verticalAlign: -2, marginRight: 4 }} /> Preview
                    </button>
                  )}
                  <button
                    type="button"
                    className={`filter-tab${(viewMode === 'text' || !hasRender) ? ' active' : ''}`}
                    onClick={() => setViewMode('text')}
                  >
                    <FileText size={13} style={{ verticalAlign: -2, marginRight: 4 }} /> Text &amp; OCR
                  </button>
                  {currentPageObj?.tables?.length > 0 && (
                    <button
                      type="button"
                      className={`filter-tab${viewMode === 'tables' ? ' active' : ''}`}
                      onClick={() => setViewMode('tables')}
                    >
                      <Table2 size={13} style={{ verticalAlign: -2, marginRight: 4 }} /> Tables ({currentPageObj.tables.length})
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={handleExplainPage}
                  disabled={explaining || !currentPageObj}
                >
                  {explaining ? <Loader size={14} className="animate-spin" /> : <Sparkles size={14} />}
                  Explain Page
                </button>
              </div>
            </div>

            {currentPageObj ? (
              viewMode === 'rendered' && hasRender ? (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginBottom: 10 }}>
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => setZoom((z) => Math.max(50, z - 20))}>
                      <ZoomOut size={14} />
                    </button>
                    <span style={{ fontSize: 12.5, alignSelf: 'center', minWidth: 44, textAlign: 'center' }}>{zoom}%</span>
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => setZoom((z) => Math.min(200, z + 20))}>
                      <ZoomIn size={14} />
                    </button>
                  </div>
                  <div className="page-preview-frame">
                    {imageLoading ? (
                      <div className="spinner spinner-lg" style={{ margin: '48px auto' }} />
                    ) : pageImageUrl ? (
                      <img
                        src={pageImageUrl}
                        alt={`Page ${currentPageObj.page_number} preview`}
                        className="page-preview-img"
                        style={{ width: `${zoom}%`, maxWidth: 'none' }}
                      />
                    ) : (
                      <p style={{ color: 'var(--text-tertiary)', padding: 24 }}>Page preview unavailable.</p>
                    )}
                  </div>
                </div>
              ) : viewMode === 'tables' && currentPageObj.tables?.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {currentPageObj.tables.map((tbl, idx) => (
                    <pre
                      key={idx}
                      style={{
                        fontFamily: 'var(--font-mono)', fontSize: 12.5, padding: 14,
                        background: 'var(--bg-primary)', border: '1px solid var(--border)',
                        borderRadius: 'var(--radius-md)', overflowX: 'auto', whiteSpace: 'pre-wrap'
                      }}
                    >
                      {tbl}
                    </pre>
                  ))}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {currentPageObj.headings?.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {currentPageObj.headings.map((h, i) => (
                        <span key={i} className="badge badge-neutral">{h}</span>
                      ))}
                    </div>
                  )}
                  <div style={{ fontSize: 14, lineHeight: 1.75, color: 'var(--text-primary)', whiteSpace: 'pre-wrap' }}>
                    {currentPageObj.text_content || 'No native text extracted on this page.'}
                  </div>
                  {currentPageObj.ocr_text && (
                    <div style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--accent)', marginBottom: 6 }}>
                        Tesseract OCR Text
                      </div>
                      <pre style={{
                        fontFamily: 'var(--font-mono)', fontSize: 12.5, lineHeight: 1.6,
                        background: 'var(--bg-primary)', padding: 12, borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--border)', whiteSpace: 'pre-wrap'
                      }}>
                        {currentPageObj.ocr_text}
                      </pre>
                    </div>
                  )}
                </div>
              )
            ) : (
              <div style={{ color: 'var(--text-tertiary)', fontSize: 14 }}>Page content not available.</div>
            )}
          </div>

          {explanation && (
            <div className="card" style={{ borderLeft: '3px solid var(--accent)' }}>
              <h3 style={{ fontSize: 16, fontWeight: 600, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Sparkles size={16} style={{ color: 'var(--accent)' }} /> AI Page Explanation
              </h3>
              <div style={{ fontSize: 14, lineHeight: 1.75, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
                {explanation.summary}
              </div>

              {explanation.key_information?.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>Key Information</div>
                  <ul style={{ paddingLeft: 18, fontSize: 13.5, color: 'var(--text-secondary)' }}>
                    {explanation.key_information.map((item, idx) => <li key={idx}>{item}</li>)}
                  </ul>
                </div>
              )}

              {explanation.important_numbers?.length > 0 && (
                <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {explanation.important_numbers.map((num, idx) => (
                    <span key={idx} className="badge badge-neutral">
                      {num.label}: {num.value}
                    </span>
                  ))}
                </div>
              )}

              {explanation.main_conclusion && (
                <div style={{ marginTop: 14, paddingTop: 10, borderTop: '1px solid var(--border)', fontSize: 13.5 }}>
                  <strong>Conclusion:</strong> {explanation.main_conclusion}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
