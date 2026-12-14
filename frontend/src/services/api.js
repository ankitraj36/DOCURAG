/**
 * DocuRAG - API Service
 * Centralized API client with automatic session isolation headers and error normalization.
 */
import axios from 'axios';

export const ACTIVE_SESSION_STORAGE_KEY = 'docurag_active_session';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 120000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor for auth token + active session isolation header
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('docurag_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const sessionId = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
  if (sessionId) {
    config.headers['X-Session-ID'] = sessionId;
  }
  return config;
});

function formatApiError(error) {
  const detail = error.response?.data?.detail;
  if (Array.isArray(detail)) {
    return detail.map((d) => d.msg || JSON.stringify(d)).join('; ');
  }
  if (typeof detail === 'string' && detail.trim()) {
    return detail;
  }
  return error.message || 'Request failed. Please try again.';
}

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const message = formatApiError(error);
    return Promise.reject({ message, status: error.response?.status });
  }
);

// ─── Sessions ─────────────────────────────────────────────────────────────────

export const getCurrentSession = () => api.get('/sessions/current');
export const renameCurrentSession = (name) => api.patch('/sessions/current', { name });
export const clearCurrentSession = () => api.delete('/sessions/current');

// ─── Documents ────────────────────────────────────────────────────────────────

export const uploadDocument = (file, onProgress) => {
  const formData = new FormData();
  formData.append('file', file);
  return api.post('/documents/upload', formData, {
    headers: { 'Content-Type': undefined },
    timeout: 300000,
    onUploadProgress: (e) => {
      if (e.total) {
        onProgress?.(Math.round((e.loaded * 100) / e.total));
      }
    },
  });
};

export const getDocuments = (params = {}) => api.get('/documents', { params });
export const getDocument = (id) => api.get(`/documents/${id}`);
export const deleteDocument = (id) => api.delete(`/documents/${id}`);
export const reprocessDocument = (id) => api.post(`/documents/${id}/process`);

export const fetchDocumentPageImageUrl = async (docId, pageNumber) => {
  const res = await api.get(`/documents/${docId}/pages/${pageNumber}/image`, {
    responseType: 'blob',
  });
  return URL.createObjectURL(res.data);
};

export const fetchDocumentFileBlob = async (docId) => {
  const res = await api.get(`/documents/${docId}/file`, {
    responseType: 'blob',
  });
  return res.data;
};

export const summarizeDocument = (data) => api.post('/documents/summarize', data);
export const compareDocuments = (data) => api.post('/documents/compare', data);
export const explainPage = (data) => api.post('/documents/explain-page', data);

// ─── Search ───────────────────────────────────────────────────────────────────

export const searchDocuments = (data) => api.post('/search', data);

// ─── Chat ─────────────────────────────────────────────────────────────────────

export const sendChatMessage = (data) => api.post('/chat', data);
export const getConversations = () => api.get('/chat/conversations');
export const getConversationMessages = (id) => api.get(`/chat/conversations/${id}`);
export const deleteConversation = (id) => api.delete(`/chat/conversations/${id}`);

// ─── Image Analysis ──────────────────────────────────────────────────────────

export const analyzeImage = (file, query) => {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('query', query || 'Describe this image in detail.');
  return api.post('/image/analyze', formData, {
    headers: { 'Content-Type': undefined },
    timeout: 300000,
  });
};

// ─── Evaluation, Analytics, Settings & Health ────────────────────────────────

export const getEvaluation = () => api.get('/evaluation');
export const runEvaluationBenchmark = () => api.post('/evaluation/run');
export const getAnalytics = () => api.get('/analytics');
export const getSettings = () => api.get('/settings');
export const updateSettings = (data) => api.put('/settings', data);
export const getHealth = () => api.get('/health');

export default api;
