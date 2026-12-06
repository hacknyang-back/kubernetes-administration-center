// Kubernetes API transport. All cluster access goes through the API server (no SSH).
// Auth (client certs, tokens, exec plugins) is applied by @kubernetes/client-node's KubeConfig.
// https://kubernetes.io/docs/reference/using-api/api-concepts/
import { KubeConfig } from '@kubernetes/client-node';
import http from 'node:http';
import https from 'node:https';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const FIELD_MANAGER = 'hacknyang-kac';

export class KubeError extends Error {
  status: number; reason: string; kind: string; details?: any;
  constructor(status: number, reason: string, message: string, details?: any) {
    super(message);
    this.status = status; this.reason = reason; this.details = details;
    this.kind = classify(status, reason);
  }
}

// Error category shown to the user verbatim (master prompt §0.3).
export function classify(status: number, reason = ''): string {
  if (status === 0) return reason === 'timeout' ? 'timeout' : reason === 'config' || reason === 'no_config' ? 'config' : 'network';
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 405 || status === 406) return 'unsupported';
  if (status === 409) return 'conflict';
  if (status === 410) return 'gone';
  if (status === 422) return 'invalid';
  if (status === 429) return 'throttled';
  if (status >= 500) return 'server_error';
  return 'error';
}

let kc: KubeConfig | null = null;
let loadError: string | null = null;
let sourcePath: string | null = null;

export function kubeconfigPath(): string | null {
  const env = process.env.KAC_KUBECONFIG || process.env.KUBECONFIG;
  if (env) return env.split(':')[0];
  const def = join(homedir(), '.kube', 'config');
  return existsSync(def) ? def : null;
}

/** Load (or reload) kubeconfig. Never writes the file. */
export function loadConfig(context?: string) {
  const next = new KubeConfig();
  try {
    const p = kubeconfigPath();
    if (p) { next.loadFromFile(p); sourcePath = p; }
    else if (process.env.KUBERNETES_SERVICE_HOST) { next.loadFromCluster(); sourcePath = 'in-cluster'; }
    else throw new Error('kubeconfig를 찾을 수 없습니다. KAC_KUBECONFIG 또는 KUBECONFIG를 지정하세요.');
    if (context) next.setCurrentContext(context);
    if (!next.getCurrentCluster()) throw new Error('현재 context에 cluster가 없습니다.');
    kc = next; loadError = null;
  } catch (e: any) {
    kc = null; loadError = e.message;
  }
  return { ok: !!kc, error: loadError };
}

export function configInfo() {
  return {
    source: sourcePath,
    error: loadError,
    current: kc?.getCurrentContext() ?? null,
    server: kc?.getCurrentCluster()?.server ?? null,
    // Context names, cluster names and namespaces only — never credentials.
    contexts: (kc?.getContexts() ?? []).map((c) => ({ name: c.name, cluster: c.cluster, namespace: c.namespace ?? null })),
  };
}

export type Req = { method?: string; path: string; query?: Record<string, any>; body?: any; contentType?: string; timeoutMs?: number; accept?: string };

function buildUrl(path: string, query?: Record<string, any>) {
  if (!kc) throw new KubeError(0, 'no_config', loadError ?? '클러스터에 연결되지 않았습니다.');
  const server = kc.getCurrentCluster()!.server.replace(/\/$/, '');
  const u = new URL(server + path);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  return u;
}

async function open(r: Req): Promise<http.IncomingMessage> {
  const u = buildUrl(r.path, r.query);
  const opts: any = { method: r.method ?? 'GET', headers: { Accept: r.accept ?? 'application/json', 'User-Agent': 'hacknyang-kac/0.1' } };
  try { await kc!.applyToHTTPSOptions(opts); }
  catch (e: any) { throw new KubeError(0, 'config', `자격 증명/TLS 설정 오류: ${e.message}`); } // e.g. exec plugin failed
  if (u.protocol === 'http:') delete opts.agent; // plain-http servers (local test fixtures only)
  let payload: string | undefined;
  if (r.body !== undefined) {
    payload = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    opts.headers['Content-Type'] = r.contentType ?? 'application/json';
    opts.headers['Content-Length'] = Buffer.byteLength(payload);
  }
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(u, opts, resolve);
    req.setTimeout(r.timeoutMs ?? 15000, () => req.destroy(new KubeError(0, 'timeout', `API 서버 응답 시간 초과 (${r.timeoutMs ?? 15000}ms)`)));
    req.on('error', (e: any) => reject(e instanceof KubeError ? e : new KubeError(0, 'network', `API 서버 연결 실패: ${e.code ?? ''} ${e.message}`)));
    if (payload) req.write(payload);
    req.end();
  });
}

function readAll(res: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    res.on('error', reject);
  });
}

function toError(status: number, text: string): KubeError {
  let s: any = null;
  try { s = JSON.parse(text); } catch {}
  return new KubeError(status, s?.reason ?? 'error', s?.message ?? (text.slice(0, 300) || `HTTP ${status}`), s?.details);
}

export type KubeResult<T = any> = { data: T; warnings: string[] };

/** JSON request. Returns body + API server Warning headers (e.g. Pod Security Admission). */
export async function kreq<T = any>(r: Req): Promise<KubeResult<T>> {
  const res = await open(r);
  const text = await readAll(res);
  const status = res.statusCode ?? 0;
  if (status >= 400) throw toError(status, text);
  return { data: (text && /json/.test(res.headers['content-type'] ?? '') ? JSON.parse(text) : text) as T, warnings: parseWarnings(res.headers.warning) };
}

export const kget = async <T = any>(path: string, query?: Record<string, any>) => (await kreq<T>({ path, query })).data;

/** Streaming request (logs, watch). Caller owns the response stream. */
export async function kstream(r: Req): Promise<http.IncomingMessage> {
  const res = await open({ ...r, timeoutMs: r.timeoutMs ?? 0 });
  const status = res.statusCode ?? 0;
  if (status >= 400) throw toError(status, await readAll(res));
  return res;
}

// RFC 7234 warning header: 299 - "text"
export function parseWarnings(h: string | string[] | undefined): string[] {
  const all = Array.isArray(h) ? h : h ? [h] : [];
  return all.flatMap((v) => [...v.matchAll(/\d{3}\s+\S+\s+"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\"/g, '"')));
}

export function connected() { return !!kc; }
/** For WebSocket subresources (exec, portforward) — client-node does the auth and the channel protocol. */
export function kubeConfig() { return kc; }
