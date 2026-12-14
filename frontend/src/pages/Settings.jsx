import { useEffect, useState } from 'react'
import { Key, Database, Server, Save, Trash2, FolderEdit } from 'lucide-react'
import { getHealth, getSettings, updateSettings } from '../services/api'
import { useAppContext } from '../context/useAppContext'

export default function Settings() {
  const {
    activeSession,
    renameActiveSession,
    deleteActiveSessionData,
    showToast,
  } = useAppContext()

  const [config, setConfig] = useState(null)
  const [health, setHealth] = useState(null)
  const [saving, setSaving] = useState(false)
  const [sessionName, setSessionName] = useState(activeSession?.name || '')
  const [confirmClear, setConfirmClear] = useState(false)

  useEffect(() => {
    let active = true
    Promise.all([getSettings(), getHealth()])
      .then(([sRes, hRes]) => {
        if (!active) return
        setConfig(sRes.data)
        setHealth(hRes.data)
      })
      .catch((err) => {
        if (active) showToast(err.message || 'Unable to load backend settings', 'error')
      })
    return () => { active = false }
  }, [showToast])

  const handleSave = async (e) => {
    e.preventDefault()
    if (!config) return
    if (config.chunk_overlap >= config.chunk_size) {
      showToast('Chunk overlap must be smaller than chunk size', 'error')
      return
    }
    setSaving(true)
    try {
      const res = await updateSettings({
        llm_model: config.llm_model,
        embedding_model: config.embedding_model,
        chunk_size: Number(config.chunk_size),
        chunk_overlap: Number(config.chunk_overlap),
        top_k: Number(config.top_k),
        rerank_top_k: Number(config.rerank_top_k),
        ocr_engine: config.ocr_engine,
      })
      setConfig(res.data)
      showToast('Runtime settings saved', 'success')
    } catch (err) {
      showToast(err.message || 'Failed to save settings', 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Settings</h1>
          <p>Manage session workspace and live RAG pipeline configuration</p>
        </div>
      </div>

      {/* Active Session Management */}
      <div className="card" style={{ marginBottom: 20 }}>
        <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
          <FolderEdit size={16} /> Active Document Session
        </h3>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
          <input
            className="input"
            style={{ maxWidth: 320 }}
            value={sessionName}
            onChange={(e) => setSessionName(e.target.value)}
            placeholder="Workspace name"
            aria-label="Session name"
          />
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => renameActiveSession(sessionName)}
            disabled={!sessionName.trim()}
          >
            Rename Session
          </button>
        </div>

        {confirmClear ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, color: 'var(--error)' }}>
              Delete all documents, vectors, and chats in this session?
            </span>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={async () => {
                await deleteActiveSessionData()
                setConfirmClear(false)
              }}
            >
              Confirm Clear
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmClear(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirmClear(true)}>
            <Trash2 size={14} /> Clear Session Documents &amp; Chats
          </button>
        )}
      </div>

      {config && (
        <form onSubmit={handleSave}>
          <div className="card" style={{ marginBottom: 20 }}>
            <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Key size={16} /> LLM &amp; Provider Configuration
            </h3>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
              <span className={`badge ${config.google_api_configured ? 'badge-success' : 'badge-neutral'}`}>
                Google Gemini API: {config.google_api_configured ? 'Configured' : 'Not set'}
              </span>
              <span className={`badge ${config.openai_api_configured ? 'badge-success' : 'badge-neutral'}`}>
                OpenAI API: {config.openai_api_configured ? 'Configured' : 'Not set'}
              </span>
              <span className="badge badge-info">Active Provider: {config.llm_provider}</span>
            </div>

            <div className="settings-grid">
              <div className="input-group">
                <label htmlFor="llm-model">LLM Model</label>
                <select
                  id="llm-model"
                  className="input"
                  value={config.llm_model}
                  onChange={(e) => setConfig({ ...config, llm_model: e.target.value })}
                >
                  <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash Lite (Fast)</option>
                  <option value="gemini-3-flash-preview">Gemini 3 Flash Preview</option>
                  <option value="gemini-3.5-flash">Gemini 3.5 Flash</option>
                  <option value="gpt-4o">GPT-4o (requires OPENAI_API_KEY)</option>
                  <option value="gpt-4o-mini">GPT-4o Mini (requires OPENAI_API_KEY)</option>
                </select>
              </div>
              <div className="input-group">
                <label htmlFor="emb-model">Embedding Model</label>
                <input
                  id="emb-model"
                  className="input"
                  value={config.embedding_model}
                  onChange={(e) => setConfig({ ...config, embedding_model: e.target.value })}
                />
              </div>
            </div>
          </div>

          <div className="card" style={{ marginBottom: 20 }}>
            <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Database size={16} /> Chunking, Retrieval &amp; OCR
            </h3>
            <div className="settings-grid">
              <div className="input-group">
                <label htmlFor="chunk-size">Chunk Size (words)</label>
                <input
                  id="chunk-size"
                  className="input"
                  type="number"
                  min={128}
                  max={2048}
                  value={config.chunk_size}
                  onChange={(e) => setConfig({ ...config, chunk_size: Number(e.target.value) })}
                />
              </div>
              <div className="input-group">
                <label htmlFor="chunk-overlap">Chunk Overlap (words)</label>
                <input
                  id="chunk-overlap"
                  className="input"
                  type="number"
                  min={0}
                  max={512}
                  value={config.chunk_overlap}
                  onChange={(e) => setConfig({ ...config, chunk_overlap: Number(e.target.value) })}
                />
              </div>
              <div className="input-group">
                <label htmlFor="top-k">Top-K Retrieval</label>
                <input
                  id="top-k"
                  className="input"
                  type="number"
                  min={1}
                  max={50}
                  value={config.top_k}
                  onChange={(e) => setConfig({ ...config, top_k: Number(e.target.value) })}
                />
              </div>
              <div className="input-group">
                <label htmlFor="rerank-top-k">Rerank Top-K</label>
                <input
                  id="rerank-top-k"
                  className="input"
                  type="number"
                  min={1}
                  max={20}
                  value={config.rerank_top_k}
                  onChange={(e) => setConfig({ ...config, rerank_top_k: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="input-group" style={{ marginBottom: 0 }}>
              <label htmlFor="ocr-engine">OCR Engine</label>
              <select
                id="ocr-engine"
                className="input"
                value={config.ocr_engine}
                onChange={(e) => setConfig({ ...config, ocr_engine: e.target.value })}
              >
                <option value="tesseract">Tesseract OCR</option>
                <option value="paddleocr">PaddleOCR</option>
              </select>
            </div>
          </div>

          <button type="submit" className="btn btn-primary" disabled={saving}>
            <Save size={15} /> {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </form>
      )}

      {health && (
        <div className="card" style={{ marginTop: 20 }}>
          <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Server size={16} /> Live Backend Diagnostics
          </h3>
          <div className="settings-grid">
            <div style={{ fontSize: 13.5 }}><span style={{ color: 'var(--text-tertiary)' }}>Status: </span><strong>{health.status}</strong></div>
            <div style={{ fontSize: 13.5 }}><span style={{ color: 'var(--text-tertiary)' }}>Database: </span><strong>{health.database}</strong></div>
            <div style={{ fontSize: 13.5 }}><span style={{ color: 'var(--text-tertiary)' }}>Vector Store: </span><strong>{health.vector_store} ({health.vector_count} vectors)</strong></div>
            <div style={{ fontSize: 13.5 }}><span style={{ color: 'var(--text-tertiary)' }}>Tesseract OCR: </span><strong>{health.ocr_available ? 'Installed' : 'Unavailable'}</strong></div>
          </div>
        </div>
      )}
    </div>
  )
}
