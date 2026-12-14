import { useEffect, useState } from 'react'
import {
  BarChart3, Target, Zap, Clock, FileText, Hash,
  TrendingUp, CheckCircle, AlertTriangle, Play, Loader, RefreshCw
} from 'lucide-react'
import { getEvaluation, runEvaluationBenchmark } from '../services/api'
import { useAppContext } from '../context/useAppContext'

export default function Evaluation() {
  const { sessionVersion, showToast } = useAppContext()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)

  const reload = async () => {
    setLoading(true)
    try {
      const r = await getEvaluation()
      setData(r.data)
    } catch {
      setData({ metrics: { retrieval: {}, generation: {}, system: {} }, history: [], total_evaluations: 0 })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    getEvaluation()
      .then((r) => {
        if (active) setData(r.data)
      })
      .catch(() => {
        if (active) setData({ metrics: { retrieval: {}, generation: {}, system: {} }, history: [], total_evaluations: 0 })
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [sessionVersion])

  const handleRunBenchmark = async () => {
    setRunning(true)
    try {
      const r = await runEvaluationBenchmark()
      setData(r.data)
      showToast('Retrieval benchmark completed', 'success')
    } catch (err) {
      showToast(err.message || 'Benchmark failed', 'error')
    } finally {
      setRunning(false)
    }
  }

  if (loading) {
    return (
      <div>
        <div className="page-header">
          <div><h1>RAG Evaluation</h1><p>Loading metrics...</p></div>
        </div>
        <div className="stats-grid">
          {[1, 2, 3, 4].map((i) => <div key={i} className="skeleton skeleton-card" style={{ height: 100 }} />)}
        </div>
      </div>
    )
  }

  const { retrieval, generation, system } = data.metrics

  const metricCard = (label, value, icon) => (
    <div className="metric-card">
      <div className="metric-label">{label}</div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div className="metric-value">
          {typeof value === 'number' ? `${(value * 100).toFixed(1)}%` : value || 'N/A'}
        </div>
        {icon}
      </div>
      {typeof value === 'number' && (
        <div className="metric-bar">
          <div className="metric-bar-fill" style={{ width: `${Math.min(100, value * 100)}%` }} />
        </div>
      )}
    </div>
  )

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>RAG Evaluation Dashboard</h1>
          <p>Measured retrieval &amp; generation metrics for the active session</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={reload} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={handleRunBenchmark} disabled={running}>
            {running ? <Loader size={14} className="animate-spin" /> : <Play size={14} />}
            Run Retrieval Benchmark
          </button>
        </div>
      </div>

      <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>System Overview</h2>
      <div className="stats-grid" style={{ marginBottom: 28 }}>
        <div className="stat-card">
          <div className="stat-icon"><FileText size={18} /></div>
          <div className="stat-content"><h3>{system.total_documents || 0}</h3><p>Documents</p></div>
        </div>
        <div className="stat-card">
          <div className="stat-icon"><Hash size={18} /></div>
          <div className="stat-content"><h3>{system.total_chunks || 0}</h3><p>Chunks Indexed</p></div>
        </div>
        <div className="stat-card">
          <div className="stat-icon accent"><Clock size={18} /></div>
          <div className="stat-content"><h3>{Math.round(system.avg_response_time_ms || 0)}ms</h3><p>Avg Response Time</p></div>
        </div>
        <div className="stat-card">
          <div className="stat-icon"><BarChart3 size={18} /></div>
          <div className="stat-content"><h3>{data.total_evaluations}</h3><p>Total Evaluations</p></div>
        </div>
      </div>

      <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Retrieval Metrics</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14, marginBottom: 28 }}>
        {metricCard('Precision@K', retrieval.precision_at_k, <Target size={18} />)}
        {metricCard('Recall@K', retrieval.recall_at_k, <TrendingUp size={18} />)}
        {metricCard('MRR', retrieval.mrr, <Zap size={18} />)}
      </div>

      <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Generation Metrics</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14, marginBottom: 28 }}>
        {metricCard('Answer Relevance', generation.answer_relevance, <CheckCircle size={18} />)}
        {metricCard('Context Relevance', generation.context_relevance, <Target size={18} />)}
        {metricCard('Faithfulness', generation.faithfulness, <AlertTriangle size={18} />)}
        {metricCard('Citation Accuracy', generation.citation_accuracy, <FileText size={18} />)}
      </div>

      {data.history && data.history.length > 0 ? (
        <>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Recent Evaluations</h2>
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Query</th>
                  <th>Precision / Context</th>
                  <th>Faithfulness / Recall</th>
                  <th>Latency</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {data.history.map((h) => (
                  <tr key={h.id}>
                    <td><span className="badge badge-neutral">{h.type}</span></td>
                    <td style={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {h.query || 'N/A'}
                    </td>
                    <td>
                      {h.precision != null
                        ? `${(h.precision * 100).toFixed(0)}%`
                        : h.context_relevance != null
                          ? `${(h.context_relevance * 100).toFixed(0)}%`
                          : '—'}
                    </td>
                    <td>
                      {h.faithfulness != null
                        ? `${(h.faithfulness * 100).toFixed(0)}%`
                        : h.recall != null
                          ? `${(h.recall * 100).toFixed(0)}%`
                          : '—'}
                    </td>
                    <td>{h.response_time_ms != null ? `${h.response_time_ms}ms` : '—'}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
                      {h.created_at ? new Date(h.created_at).toLocaleDateString() : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="empty-state">
          <div className="empty-state-icon"><BarChart3 size={26} /></div>
          <h3>No evaluation data yet</h3>
          <p>Ask questions in AI Chat or run the Retrieval Benchmark to measure real metrics.</p>
        </div>
      )}
    </div>
  )
}
