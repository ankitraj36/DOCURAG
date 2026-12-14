import { useRef, useState } from 'react'
import { Image, Loader, Eye, FileText, Sparkles, AlertCircle } from 'lucide-react'
import { analyzeImage } from '../services/api'
import { useAppContext } from '../context/useAppContext'

const ALLOWED_IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.tif', '.webp']

export default function ImageAnalysis() {
  const { showToast } = useAppContext()
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [dragOver, setDragOver] = useState(false)
  const [query, setQuery] = useState('Describe this image in detail. If it contains a chart, extract the data. If it contains a table, extract the information. If it contains a diagram, explain the components.')
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)
  const inputRef = useRef(null)

  const handleFile = (f) => {
    if (!f) return
    const idx = f.name.lastIndexOf('.')
    const ext = idx >= 0 ? f.name.slice(idx).toLowerCase() : ''
    if (!ALLOWED_IMAGE_EXTS.includes(ext)) {
      showToast(`Unsupported image type (${ext}). Allowed: ${ALLOWED_IMAGE_EXTS.join(', ')}`, 'error')
      return
    }
    if (f.size === 0 || f.size > 20 * 1024 * 1024) {
      showToast('Image must be between 1 byte and 20 MB.', 'error')
      return
    }
    setFile(f)
    setResult(null)
    setError(null)
    const reader = new FileReader()
    reader.onload = (e) => setPreview(e.target.result)
    reader.readAsDataURL(f)
  }

  const handleAnalyze = async () => {
    if (!file || !query.trim()) return
    setLoading(true)
    setError(null)
    try {
      const r = await analyzeImage(file, query.trim())
      setResult(r.data)
    } catch (err) {
      const msg = err.message || 'Image analysis failed.'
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
          <h1>Image &amp; Chart Analysis</h1>
          <p>Upload images, charts, diagrams, or scanned pages for OCR and multimodal vision understanding</p>
        </div>
      </div>

      <div className="split-grid">
        <div>
          <div
            className={`dropzone${dragOver ? ' dragover' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click()
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0])
            }}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            style={{ marginBottom: 16 }}
          >
            <div className="dropzone-icon"><Image size={24} /></div>
            <h3>{file ? file.name : 'Drop an image here or click to browse'}</h3>
            <p>Supports JPG, PNG, BMP, TIFF, WebP · Max 20 MB</p>
            <input
              ref={inputRef}
              id="img-input"
              type="file"
              accept={ALLOWED_IMAGE_EXTS.join(',')}
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files[0]) handleFile(e.target.files[0])
                e.target.value = ''
              }}
            />
          </div>

          {preview && (
            <div className="card" style={{ padding: 12, marginBottom: 16 }}>
              <img
                src={preview}
                alt="Uploaded preview"
                style={{ width: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: 6, background: 'var(--bg-secondary)' }}
              />
            </div>
          )}

          <div className="card">
            <label htmlFor="vision-query" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6, display: 'block' }}>
              Analysis Prompt
            </label>
            <textarea
              id="vision-query"
              className="input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              rows={3}
            />
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: 12, width: '100%' }}
              onClick={handleAnalyze}
              disabled={!file || !query.trim() || loading}
            >
              {loading ? <><Loader size={16} className="animate-spin" /> Analyzing...</> : <><Sparkles size={16} /> Analyze Image</>}
            </button>
          </div>
        </div>

        <div>
          {error && (
            <div className="alert-banner error">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertCircle size={16} />
                <span>{error}</span>
              </div>
            </div>
          )}

          {result ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="card">
                <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Eye size={16} /> Analysis Result
                </h3>
                <div style={{ fontSize: 14, lineHeight: 1.75, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
                  {result.analysis}
                </div>
              </div>

              {result.ocr_text && (
                <div className="card">
                  <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <FileText size={14} /> Extracted Text (OCR)
                  </h3>
                  <pre style={{
                    fontSize: 12.5, color: 'var(--text-primary)', whiteSpace: 'pre-wrap',
                    fontFamily: 'var(--font-mono)', background: 'var(--bg-primary)',
                    padding: 12, borderRadius: 6, border: '1px solid var(--border)', overflowX: 'auto'
                  }}>
                    {result.ocr_text}
                  </pre>
                </div>
              )}

              {result.detected_elements && result.detected_elements.length > 0 && (
                <div className="card">
                  <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>Detected Elements</h3>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {result.detected_elements.map((e, i) => (
                      <span key={i} className="badge badge-info">{e}</span>
                    ))}
                  </div>
                </div>
              )}

              <div className="confidence-meter">
                <span style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>Confidence</span>
                <div className="confidence-bar" style={{ maxWidth: 200 }}>
                  <div
                    className={`confidence-fill ${result.confidence_score >= 0.7 ? 'high' : result.confidence_score >= 0.4 ? 'medium' : 'low'}`}
                    style={{ width: `${result.confidence_score * 100}%` }}
                  />
                </div>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{Math.round(result.confidence_score * 100)}%</span>
              </div>
            </div>
          ) : (
            <div className="empty-state">
              <div className="empty-state-icon"><Image size={28} /></div>
              <h3>Upload an image to analyze</h3>
              <p>Supports charts, graphs, diagrams, tables, screenshots, and scanned documents.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
