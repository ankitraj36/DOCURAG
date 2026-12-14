import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Upload as UploadIcon, File, CheckCircle, AlertCircle, X, Loader, Eye, MessageSquare } from 'lucide-react'
import { getDocument, uploadDocument } from '../services/api'
import { useAppContext } from '../context/useAppContext'

const ALLOWED_EXTS = ['.pdf', '.docx', '.pptx', '.txt', '.jpg', '.jpeg', '.png']
const MAX_SIZE_BYTES = 50 * 1024 * 1024

export default function Upload() {
  const { showToast } = useAppContext()
  const [files, setFiles] = useState([])
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef(null)

  const validateFile = (file) => {
    const idx = file.name.lastIndexOf('.')
    const ext = idx >= 0 ? file.name.slice(idx).toLowerCase() : ''
    if (!ALLOWED_EXTS.includes(ext)) {
      return `Unsupported type "${ext || 'unknown'}". Allowed: ${ALLOWED_EXTS.join(', ')}`
    }
    if (file.size === 0) {
      return 'File is empty (0 bytes).'
    }
    if (file.size > MAX_SIZE_BYTES) {
      return `File exceeds 50 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`
    }
    return null
  }

  const uploadFile = useCallback(async function doUpload(fileEntry, retryCount = 0) {
    setFiles((prev) => prev.map((f) => (f.id === fileEntry.id ? { ...f, status: 'uploading', error: null } : f)))
    try {
      const res = await uploadDocument(fileEntry.file, (progress) => {
        setFiles((prev) => prev.map((f) => (f.id === fileEntry.id ? { ...f, progress } : f)))
      })
      const payload = res.data
      const initialProcessingStatus = payload.status || 'pending'
      const nextUiStatus =
        initialProcessingStatus === 'processed'
          ? 'processed'
          : initialProcessingStatus === 'failed'
            ? 'error'
            : 'processing'

      setFiles((prev) =>
        prev.map((f) =>
          f.id === fileEntry.id
            ? {
                ...f,
                status: nextUiStatus,
                result: payload,
                progress: 100,
                duplicate: Boolean(payload.duplicate),
              }
            : f
        )
      )
      if (payload.duplicate) {
        showToast(payload.message || 'Duplicate document reused', 'info')
      } else {
        showToast(`Uploaded ${fileEntry.file.name}`, 'success')
      }
    } catch (err) {
      if (retryCount < 1 && (!err.status || err.message?.includes('Network'))) {
        return doUpload(fileEntry, retryCount + 1)
      }
      const errorMsg = err.message || 'Upload failed. Check backend connection.'
      setFiles((prev) =>
        prev.map((f) => (f.id === fileEntry.id ? { ...f, status: 'error', error: errorMsg, progress: 0 } : f))
      )
      showToast(errorMsg, 'error')
    }
  }, [showToast])

  const addFiles = useCallback(
    (fileList) => {
      const entries = Array.from(fileList || []).map((f) => {
        const validationError = validateFile(f)
        return {
          file: f,
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          progress: 0,
          status: validationError ? 'error' : 'pending',
          result: null,
          error: validationError,
          duplicate: false,
        }
      })
      if (!entries.length) return
      setFiles((prev) => [...prev, ...entries])
      entries.forEach((entry) => {
        if (!entry.error) {
          uploadFile(entry)
        } else {
          showToast(`${entry.file.name}: ${entry.error}`, 'error')
        }
      })
    },
    [uploadFile, showToast]
  )

  // Poll backend status for documents still in processing state
  useEffect(() => {
    const processingEntries = files.filter((f) => f.status === 'processing' && f.result?.id)
    if (!processingEntries.length) return undefined

    const timer = setInterval(async () => {
      for (const entry of processingEntries) {
        try {
          const res = await getDocument(entry.result.id)
          const doc = res.data
          if (doc.status === 'processed') {
            setFiles((prev) =>
              prev.map((f) => (f.id === entry.id ? { ...f, status: 'processed', docDetail: doc } : f))
            )
            showToast(`Processed ${doc.original_filename} (${doc.num_chunks} chunks)`, 'success')
          } else if (doc.status === 'failed') {
            setFiles((prev) =>
              prev.map((f) =>
                f.id === entry.id
                  ? { ...f, status: 'error', error: doc.error_message || 'Document processing failed' }
                  : f
              )
            )
            showToast(`Processing failed: ${doc.original_filename}`, 'error')
          }
        } catch {
          // Keep polling until resolved
        }
      }
    }, 1800)

    return () => clearInterval(timer)
  }, [files, showToast])

  const removeFile = (id) => setFiles((prev) => prev.filter((f) => f.id !== id))

  const onDrop = useCallback(
    (e) => {
      e.preventDefault()
      setDragOver(false)
      addFiles(e.dataTransfer.files)
    },
    [addFiles]
  )

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Upload Documents</h1>
          <p>Upload PDFs, DOCX, PPTX, TXT, or scanned images for extraction, OCR, and vector indexing</p>
        </div>
        <Link to="/documents" className="btn btn-secondary btn-sm">View Library</Link>
      </div>

      <div
        className={`dropzone${dragOver ? ' dragover' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click()
        }}
        onDrop={onDrop}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
      >
        <div className="dropzone-icon"><UploadIcon size={24} /></div>
        <h3>Drop files here or click to browse</h3>
        <p>Supports PDF, DOCX, PPTX, TXT, JPG, JPEG, PNG · Max 50 MB per file</p>
        <input
          ref={fileInputRef}
          id="file-input"
          type="file"
          multiple
          accept={ALLOWED_EXTS.join(',')}
          style={{ display: 'none' }}
          onChange={(e) => {
            addFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      {files.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>
            Uploads ({files.filter((f) => f.status === 'processed').length}/{files.length} indexed)
          </h3>
          {files.map((f) => (
            <div
              key={f.id}
              className="card"
              style={{
                marginBottom: 10, padding: 14, display: 'flex',
                alignItems: 'center', gap: 14, flexWrap: 'wrap'
              }}
            >
              <File size={20} style={{ flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 180 }}>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {f.file.name}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-tertiary)' }}>
                  {(f.file.size / 1024).toFixed(0)} KB
                  {f.status === 'uploading' && ` · Uploading ${f.progress}%`}
                  {f.status === 'processing' && ' · Extracting text, OCR & embeddings...'}
                  {f.status === 'processed' && f.docDetail && (
                    <span style={{ color: 'var(--success)' }}>
                      {' '}· Ready ({f.docDetail.num_pages} pages, {f.docDetail.num_chunks} chunks{f.docDetail.ocr_applied ? ', OCR' : ''})
                    </span>
                  )}
                  {f.duplicate && (
                    <span style={{ color: 'var(--accent)' }}> · Duplicate reused</span>
                  )}
                  {f.error && <span style={{ color: 'var(--error)' }}> · {f.error}</span>}
                </div>
                {(f.status === 'uploading' || f.status === 'processing') && (
                  <div className="progress-bar" style={{ marginTop: 8 }}>
                    <div
                      className="progress-bar-fill"
                      style={{ width: f.status === 'processing' ? '100%' : `${f.progress}%` }}
                    />
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                {f.status === 'processed' && f.result?.id && (
                  <>
                    <Link to={`/documents/${f.result.id}`} className="btn btn-sm btn-secondary">
                      <Eye size={14} /> View
                    </Link>
                    <Link to={`/chat?doc=${f.result.id}`} className="btn btn-sm btn-primary">
                      <MessageSquare size={14} /> Ask AI
                    </Link>
                    <CheckCircle size={18} style={{ color: 'var(--success)' }} />
                  </>
                )}
                {f.status === 'error' && <AlertCircle size={18} style={{ color: 'var(--error)' }} />}
                {(f.status === 'uploading' || f.status === 'processing') && (
                  <Loader size={18} className="animate-spin" style={{ color: 'var(--warning)' }} />
                )}
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  aria-label="Remove item"
                  onClick={() => removeFile(f.id)}
                >
                  <X size={16} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
