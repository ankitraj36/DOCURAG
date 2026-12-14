import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Send, Bot, User, FileText, Sparkles, Plus,
  ChevronRight, BookOpen, Loader, Trash2, PanelLeft, X
} from 'lucide-react'
import {
  deleteConversation, getConversationMessages, getConversations,
  getDocuments, sendChatMessage
} from '../services/api'
import { useAppContext } from '../context/useAppContext'

export default function Chat() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const { sessionVersion, showToast } = useAppContext()

  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [conversationId, setConversationId] = useState(null)
  const [conversations, setConversations] = useState([])
  const [docs, setDocs] = useState([])
  const selectedDocId = searchParams.get('doc') || ''
  const [historyOpen, setHistoryOpen] = useState(false)
  const messagesEnd = useRef(null)

  const refreshConversations = useCallback(async () => {
    try {
      const r = await getConversations()
      setConversations(r.data || [])
    } catch {
      setConversations([])
    }
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([getConversations(), getDocuments({ page_size: 100, status: 'processed' })])
      .then(([convRes, docsRes]) => {
        if (!active) return
        setConversations(convRes.data || [])
        setDocs(docsRes.data.documents || [])
      })
      .catch(() => {
        if (!active) return
        setConversations([])
        setDocs([])
      })
    return () => { active = false }
  }, [sessionVersion])

  useEffect(() => {
    messagesEnd.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const loadConversation = async (id) => {
    try {
      const r = await getConversationMessages(id)
      setMessages(
        (r.data || []).map((m) => ({
          role: m.role,
          content: m.content,
          citations: m.citations,
          confidence: m.confidence_score,
        }))
      )
      setConversationId(id)
      setHistoryOpen(false)
    } catch (err) {
      showToast(err.message || 'Unable to load conversation', 'error')
    }
  }

  const handleDeleteConv = async (e, id) => {
    e.stopPropagation()
    try {
      await deleteConversation(id)
      if (conversationId === id) {
        setConversationId(null)
        setMessages([])
      }
      await refreshConversations()
      showToast('Conversation deleted', 'success')
    } catch (err) {
      showToast(err.message || 'Failed to delete conversation', 'error')
    }
  }

  const submitQuery = async (queryText) => {
    const query = queryText.trim()
    if (!query || loading) return
    setInput('')
    setMessages((prev) => [...prev, { role: 'user', content: query }])
    setLoading(true)

    try {
      const r = await sendChatMessage({
        query,
        conversation_id: conversationId,
        document_ids: selectedDocId ? [selectedDocId] : undefined,
      })
      const d = r.data
      if (d.conversation_id) setConversationId(d.conversation_id)
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: d.answer,
          citations: d.citations,
          confidence: d.confidence_score,
          related: d.related_questions,
          responseTime: d.response_time_ms,
          chunks: d.retrieved_chunks,
        },
      ])
      refreshConversations()
    } catch (err) {
      const errMsg = err.message || 'Failed to generate answer. Please check the backend.'
      showToast(errMsg, 'error')
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: `Error: ${errMsg}` },
      ])
    } finally {
      setLoading(false)
    }
  }

  const newChat = () => {
    setMessages([])
    setConversationId(null)
    setInput('')
    setHistoryOpen(false)
  }

  const confLevel = (score) => {
    if (score >= 0.7) return 'high'
    if (score >= 0.4) return 'medium'
    return 'low'
  }

  return (
    <div className="chat-shell">
      {/* Conversation History Sidebar */}
      <div className={`chat-history-sidebar${historyOpen ? ' open' : ''}`}>
        <div style={{ padding: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={newChat}>
            <Plus size={15} /> New Chat
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost chat-history-close"
            aria-label="Close chat history"
            onClick={() => setHistoryOpen(false)}
          >
            <X size={16} />
          </button>
        </div>
        <div className="chat-history-list">
          {conversations.length === 0 ? (
            <div style={{ padding: '12px 10px', fontSize: 12.5, color: 'var(--text-tertiary)' }}>
              No conversations in this session yet.
            </div>
          ) : (
            conversations.map((c) => (
              <div
                key={c.id}
                onClick={() => loadConversation(c.id)}
                className={`chat-conv-row${conversationId === c.id ? ' active' : ''}`}
              >
                <FileText size={13} style={{ flexShrink: 0 }} />
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {c.title}
                </span>
                <button
                  type="button"
                  onClick={(e) => handleDeleteConv(e, c.id)}
                  title="Delete conversation"
                  style={{
                    background: 'transparent', border: 'none', color: 'inherit',
                    cursor: 'pointer', display: 'flex', opacity: 0.75, padding: 2
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Main Chat Panel */}
      <div className="chat-main">
        <div className="chat-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="btn btn-sm btn-secondary chat-history-toggle"
              onClick={() => setHistoryOpen((o) => !o)}
            >
              <PanelLeft size={14} /> History
            </button>
            <span style={{ fontWeight: 600, fontSize: 14 }}>RAG Chat</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label htmlFor="chat-doc-scope" style={{ fontSize: 12.5, color: 'var(--text-tertiary)' }}>Scope:</label>
            <select
              id="chat-doc-scope"
              className="input"
              style={{ width: 'auto', minWidth: 180, maxWidth: 260, padding: '6px 10px', fontSize: 13 }}
              value={selectedDocId}
              onChange={(e) => {
                const val = e.target.value
                if (val) setSearchParams({ doc: val })
                else setSearchParams({})
              }}
            >
              <option value="">All session documents ({docs.length})</option>
              {docs.map((d) => (
                <option key={d.id} value={d.id}>{d.original_filename}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="chat-messages">
          {messages.length === 0 && (
            <div style={{ textAlign: 'center', padding: '64px 16px' }}>
              <div style={{
                width: 56, height: 56, borderRadius: 14, margin: '0 auto 16px',
                background: 'var(--bg-secondary)', border: '1px solid var(--border)',
                display: 'flex', alignItems: 'center', justifyContent: 'center'
              }}>
                <Sparkles size={24} />
              </div>
              <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: 24, fontWeight: 600, marginBottom: 8 }}>
                Ask DocuRAG
              </h2>
              <p style={{ color: 'var(--text-secondary)', fontSize: 14, maxWidth: 420, margin: '0 auto' }}>
                Ask questions grounded strictly in your uploaded documents. Click any source citation to inspect the original page.
              </p>
            </div>
          )}

          {messages.map((msg, i) => (
            <div key={i} className={`chat-message ${msg.role}`}>
              <div className={`chat-avatar ${msg.role === 'assistant' ? 'ai' : 'user-avatar'}`}>
                {msg.role === 'assistant' ? <Bot size={16} /> : <User size={16} />}
              </div>
              <div className="chat-msg-body">
                <div className="chat-bubble">
                  <div style={{ whiteSpace: 'pre-wrap' }}>{msg.content}</div>
                </div>

                {msg.citations && msg.citations.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-tertiary)', marginBottom: 4 }}>
                      <BookOpen size={12} style={{ display: 'inline', verticalAlign: -2, marginRight: 4 }} /> Sources
                    </div>
                    {msg.citations.map((c, j) => (
                      <button
                        key={j}
                        type="button"
                        className="citation-card"
                        onClick={() => navigate(`/documents/${c.document_id}?page=${c.page_number || 1}`)}
                      >
                        <div className="citation-label">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <FileText size={12} />
                            [Source {j + 1}] {c.document_name} · Page {c.page_number || 'N/A'}
                          </span>
                          <ChevronRight size={13} />
                        </div>
                        <div className="citation-text">{c.content?.slice(0, 190)}...</div>
                      </button>
                    ))}
                  </div>
                )}

                {msg.confidence != null && (
                  <div className="confidence-meter">
                    <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>Confidence</span>
                    <div className="confidence-bar">
                      <div
                        className={`confidence-fill ${confLevel(msg.confidence)}`}
                        style={{ width: `${msg.confidence * 100}%` }}
                      />
                    </div>
                    <span
                      className="confidence-label"
                      style={{
                        color: msg.confidence >= 0.7 ? 'var(--success)' : msg.confidence >= 0.4 ? 'var(--warning)' : 'var(--error)'
                      }}
                    >
                      {Math.round(msg.confidence * 100)}%
                    </span>
                    {msg.responseTime != null && (
                      <span style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>· {msg.responseTime}ms</span>
                    )}
                  </div>
                )}

                {msg.related && msg.related.length > 0 && (
                  <div style={{ marginTop: 10, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {msg.related.map((q, j) => (
                      <button
                        key={j}
                        type="button"
                        className="btn btn-sm btn-secondary"
                        disabled={loading}
                        onClick={() => submitQuery(q)}
                      >
                        {q} <ChevronRight size={13} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="chat-message assistant">
              <div className="chat-avatar ai"><Bot size={16} /></div>
              <div className="chat-msg-body">
                <div className="chat-bubble" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Loader size={15} className="animate-spin" /> Retrieving evidence &amp; generating answer...
                </div>
              </div>
            </div>
          )}
          <div ref={messagesEnd} />
        </div>

        <div className="chat-input-area">
          <form
            className="chat-input-wrapper"
            onSubmit={(e) => {
              e.preventDefault()
              submitQuery(input)
            }}
          >
            <input
              className="input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask a question about your documents..."
              disabled={loading}
              aria-label="Question input"
            />
            <button type="submit" className="btn btn-primary" disabled={loading || !input.trim()} aria-label="Send question">
              <Send size={16} />
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
