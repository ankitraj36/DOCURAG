import { Link } from 'react-router-dom'
import {
  FileText, Search, MessageSquare, GitCompare, Shield,
  BarChart3, ArrowRight, Zap, Brain, Eye, BookOpen
} from 'lucide-react'

const features = [
  { icon: FileText, title: 'PDF Parsing & Heuristics', desc: 'Extract text, headings, Markdown tables, and embedded images from PDF, DOCX, PPTX, TXT, and image files.' },
  { icon: Search, title: 'Hybrid BM25 + FAISS Search', desc: 'Combine BM25 keyword scoring and FAISS semantic vectors with Reciprocal Rank Fusion (RRF).' },
  { icon: Eye, title: 'Tesseract OCR & Vision', desc: 'Automatically detect scanned pages, run Tesseract OCR, and analyze charts, tables, and diagrams.' },
  { icon: MessageSquare, title: 'Grounded Q&A with Citations', desc: 'Ask questions across single or multiple documents with page-level clickable source citations.' },
  { icon: GitCompare, title: 'Document Comparison', desc: 'Compare multiple documents side-by-side with structured comparison tables and key findings.' },
  { icon: Shield, title: 'Hallucination Control', desc: 'Injection-hardened prompts and confidence gating refuse unsupported claims when evidence is lacking.' },
  { icon: Brain, title: 'Visual Page Explanation', desc: 'Inspect rendered PDF pages side-by-side with text, OCR output, and AI-generated page explanations.' },
  { icon: BarChart3, title: 'RAG Evaluation Metrics', desc: 'Measure real retrieval Precision@K, Recall, MRR, faithfulness, citation accuracy, and latency.' },
  { icon: Zap, title: 'Session-Isolated Workspaces', desc: 'Create and switch isolated document sessions without cross-session data leakage.' },
]

export default function Landing() {
  return (
    <div className="landing-page">
      <nav className="landing-nav">
        <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, fontFamily: 'var(--font-serif)', fontSize: 22, fontWeight: 600 }}>
          <span className="sidebar-logo-icon"><BookOpen size={17} /></span>
          DocuRAG
        </Link>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <Link to="/documents" className="btn btn-ghost btn-sm">Library</Link>
          <Link to="/dashboard" className="btn btn-primary btn-sm">Open Workspace</Link>
        </div>
      </nav>

      <section className="landing-hero">
        <div className="landing-badge">
          <BookOpen size={14} />
          PDF Parsing &amp; Heuristic Rendering
        </div>
        <h1>
          Understand Your Documents<br />
          With <span>Verifiable Evidence</span>
        </h1>
        <p>
          DocuRAG parses PDFs, scanned pages, tables, and visual figures, indexes them with BM25 and FAISS hybrid retrieval, and generates citation-backed answers.
        </p>
        <div className="landing-actions">
          <Link to="/dashboard" className="btn btn-primary btn-lg">
            Open Dashboard <ArrowRight size={18} />
          </Link>
          <Link to="/upload" className="btn btn-secondary btn-lg">
            Upload Documents
          </Link>
        </div>
      </section>

      <section style={{ padding: '16px 24px 64px' }}>
        <div style={{ textAlign: 'center', maxWidth: 560, margin: '0 auto 36px' }}>
          <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: 30, fontWeight: 600, marginBottom: 8 }}>
            Built for Document Intelligence
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: 15 }}>
            End-to-end ingestion, OCR, heuristic rendering, hybrid retrieval, and grounded generation.
          </p>
        </div>
        <div className="landing-features">
          {features.map((f) => (
            <div className="feature-card" key={f.title}>
              <div className="feature-icon">
                <f.icon size={20} />
              </div>
              <h3>{f.title}</h3>
              <p>{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <footer style={{
        borderTop: '1px solid var(--border)', padding: '24px',
        textAlign: 'center', color: 'var(--text-tertiary)', fontSize: 13
      }}>
        DocuRAG · PDF Parsing &amp; Heuristic Rendering
      </footer>
    </div>
  )
}
