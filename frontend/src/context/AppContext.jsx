import { useCallback, useEffect, useState } from 'react';
import {
  ACTIVE_SESSION_STORAGE_KEY,
  clearCurrentSession,
  renameCurrentSession,
} from '../services/api';
import { AppContext } from './useAppContext';

const SESSIONS_LIST_KEY = 'docurag_sessions_list';

function generateSessionId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `sess_${Math.random().toString(36).slice(2, 14)}${Date.now().toString(36)}`;
}

function loadInitialSessions() {
  try {
    const rawList = localStorage.getItem(SESSIONS_LIST_KEY);
    const parsed = rawList ? JSON.parse(rawList) : [];
    const active = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const validActive = parsed.some((s) => s.id === active) ? active : parsed[0].id;
      localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, validActive);
      return { list: parsed, active: validActive };
    }
  } catch {
    // Fall back to fresh isolated session
  }
  const initialId = generateSessionId();
  const initialList = [{ id: initialId, name: 'Workspace 1', createdAt: new Date().toISOString() }];
  localStorage.setItem(SESSIONS_LIST_KEY, JSON.stringify(initialList));
  localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, initialId);
  return { list: initialList, active: initialId };
}

export function AppProvider({ children }) {
  const [initial] = useState(loadInitialSessions);
  const [sessions, setSessions] = useState(initial.list);
  const [activeSessionId, setActiveSessionId] = useState(initial.active);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    localStorage.setItem(SESSIONS_LIST_KEY, JSON.stringify(sessions));
  }, [sessions]);

  useEffect(() => {
    localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, activeSessionId);
  }, [activeSessionId]);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback((message, type = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const switchSession = useCallback((id) => {
    localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, id);
    setActiveSessionId(id);
    setSessionVersion((v) => v + 1);
  }, []);

  const createSession = useCallback(
    (name) => {
      const id = generateSessionId();
      const label = (name || '').trim() || `Workspace ${sessions.length + 1}`;
      const next = { id, name: label, createdAt: new Date().toISOString() };
      setSessions((prev) => [...prev, next]);
      localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, id);
      setActiveSessionId(id);
      setSessionVersion((v) => v + 1);
      showToast(`Switched to new session "${label}"`, 'success');
      return id;
    },
    [sessions.length, showToast]
  );

  const renameActiveSession = useCallback(
    async (newName) => {
      const cleaned = newName.trim();
      if (!cleaned) return;
      try {
        await renameCurrentSession(cleaned);
      } catch {
        // Keep local label consistent even if offline
      }
      setSessions((prev) =>
        prev.map((s) => (s.id === activeSessionId ? { ...s, name: cleaned } : s))
      );
      showToast(`Renamed session to "${cleaned}"`, 'success');
    },
    [activeSessionId, showToast]
  );

  const deleteActiveSessionData = useCallback(async () => {
    try {
      await clearCurrentSession();
    } catch (err) {
      showToast(err.message || 'Failed to clear session data', 'error');
      return false;
    }

    if (sessions.length > 1) {
      const remaining = sessions.filter((s) => s.id !== activeSessionId);
      setSessions(remaining);
      localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, remaining[0].id);
      setActiveSessionId(remaining[0].id);
    }
    setSessionVersion((v) => v + 1);
    showToast('Session documents and chat history cleared', 'success');
    return true;
  }, [activeSessionId, sessions, showToast]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];

  return (
    <AppContext.Provider
      value={{
        sessions,
        activeSession,
        activeSessionId,
        sessionVersion,
        switchSession,
        createSession,
        renameActiveSession,
        deleteActiveSessionData,
        toasts,
        showToast,
        dismissToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}
