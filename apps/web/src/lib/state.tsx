import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, post, ApiError } from './api.ts';

export type Session = { connected: boolean; sample: boolean; mode: 'read' | 'admin'; config: { source: string | null; current: string | null; server: string | null; contexts: { name: string; cluster: string; namespace: string | null }[]; error: string | null }; version: any; user: { username: string; groups?: string[] } | null; error: string | null };
type Rule = { verbs: string[]; apiGroups?: string[]; resources?: string[]; resourceNames?: string[] };

type Ctx = {
  session: Session | null; reload: () => Promise<void>; authError: boolean;
  ns: string; setNs: (n: string) => void; namespaces: string[];
  theme: string; setTheme: (t: string) => void; density: 'learn' | 'ops'; setDensity: (d: 'learn' | 'ops') => void;
  setMode: (m: 'read' | 'admin') => Promise<void>;
  can: (verb: string, group: string, resource: string) => boolean | null; rulesNs: string; rulesIncomplete: boolean;
  toast: (t: Toast) => void; toasts: Toast[];
};
export type Toast = { id?: number; kind: 'ok' | 'err' | 'warn' | 'info'; title: string; body?: string };

const C = createContext<Ctx>(null as any);
export const useApp = () => useContext(C);
const ls = (k: string, d: string) => localStorage.getItem('kac.' + k) ?? d;

export function AppProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [authError, setAuthError] = useState(false);
  const [ns, setNsState] = useState(ls('ns', ''));
  const [namespaces, setNamespaces] = useState<string[]>([]);
  const [theme, setThemeState] = useState(ls('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const [density, setDensityState] = useState<'learn' | 'ops'>(ls('density', 'learn') as any);
  const [rules, setRules] = useState<{ rules: Rule[]; ns: string; incomplete: boolean } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const tid = useRef(0);

  const toast = useCallback((t: Toast) => {
    const id = ++tid.current; setToasts((x) => [...x, { ...t, id }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), t.kind === 'err' ? 9000 : 5000);
  }, []);
  const reload = useCallback(async () => {
    try { setSession(await api<Session>('/session')); setAuthError(false); }
    catch (e) { if (e instanceof ApiError && e.status === 401) setAuthError(true); }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('kac.theme', theme); }, [theme]);
  useEffect(() => { document.documentElement.dataset.density = density; localStorage.setItem('kac.density', density); }, [density]);
  useEffect(() => {
    if (!session?.connected) return;
    api('/list?gvr=core/v1/namespaces').then((r) => setNamespaces(r.items.map((n: any) => n.metadata.name))).catch(() => setNamespaces([]));
  }, [session?.connected, session?.config.current]);
  // Permission rules for the selected namespace (SelfSubjectRulesReview).
  useEffect(() => {
    if (!session?.connected) return;
    const target = ns || 'default';
    api(`/permissions?namespace=${encodeURIComponent(target)}`).then((s) => setRules({ rules: s.resourceRules ?? [], ns: target, incomplete: !!s.incomplete })).catch(() => setRules(null));
  }, [session?.connected, session?.config.current, ns]);

  const can = useCallback((verb: string, group: string, resource: string) => {
    if (!rules) return null;
    const ok = rules.rules.some((r) => (r.verbs.includes('*') || r.verbs.includes(verb)) && (r.apiGroups ?? []).some((g) => g === '*' || g === group) && (r.resources ?? []).some((x) => x === '*' || x === resource || x === resource.split('/')[0] + '/*') && !r.resourceNames?.length);
    return ok ? true : rules.incomplete ? null : false;
  }, [rules]);

  const value = useMemo<Ctx>(() => ({
    session, reload, authError, ns, namespaces, theme, density, toast, toasts, can, rulesNs: rules?.ns ?? '', rulesIncomplete: !!rules?.incomplete,
    setNs: (n) => { setNsState(n); localStorage.setItem('kac.ns', n); },
    setTheme: setThemeState, setDensity: setDensityState,
    setMode: async (m) => { await post('/mode', { mode: m }); await reload(); },
  }), [session, reload, authError, ns, namespaces, theme, density, toast, toasts, can, rules]);
  return <C.Provider value={value}>{children}</C.Provider>;
}

/** Fetch helper with loading/error state and optional SSE-watch-driven refresh. */
export function useFetch<T = any>(path: string | null, deps: any[] = [], watch?: { gvr: string; namespace?: string }) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!path) return;
    const ac = new AbortController(); setLoading(true);
    api<T>(path, { signal: ac.signal }).then((d) => { setData(d); setError(null); }).catch((e) => { if (e.name !== 'AbortError') setError(e); }).finally(() => setLoading(false));
    return () => ac.abort();
  }, [path, tick, ...deps]);
  useEffect(() => {
    if (!watch) return;
    const es = new EventSource(`/api/watch?gvr=${encodeURIComponent(watch.gvr)}${watch.namespace ? `&namespace=${encodeURIComponent(watch.namespace)}` : ''}`);
    let t: any;
    es.onopen = () => setLive(true);
    es.onmessage = (m) => { const ev = JSON.parse(m.data); if (ev.type === 'ERROR') { setLive(false); return; } if (['ADDED', 'MODIFIED', 'DELETED', 'RESYNC'].includes(ev.type) && ev.type !== 'RESYNC') { clearTimeout(t); t = setTimeout(() => setTick((x) => x + 1), 400); } };
    es.onerror = () => setLive(false);
    return () => { es.close(); clearTimeout(t); setLive(false); };
  }, [watch?.gvr, watch?.namespace]);
  return { data, error, loading, refresh: () => setTick((x) => x + 1), live, setData };
}
