// Fetch wrapper. Errors keep the category from the server (unauthenticated / forbidden / not_found /
// conflict / invalid / network / timeout / not_served / read_only / confirm_required) so the UI can say why.
export class ApiError extends Error {
  status: number; code: string; k8sStatus?: number; reason?: string;
  constructor(status: number, body: any) {
    super(body?.message ?? `HTTP ${status}`);
    this.status = status; this.code = body?.error ?? 'error'; this.k8sStatus = body?.k8sStatus; this.reason = body?.reason;
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {
      method: opts.method ?? 'GET', signal: opts.signal, credentials: 'same-origin',
      headers: { ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(opts.method && opts.method !== 'GET' ? { 'X-KAC-Request': '1' } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e: any) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError(0, { error: 'network', message: `KAC 서버에 연결할 수 없습니다: ${e.message}` });
  }
  const text = await res.text();
  let body: any = text;
  try { body = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) throw new ApiError(res.status, typeof body === 'object' ? body : { message: text });
  return body as T;
}
export const post = <T = any>(path: string, body: any) => api<T>(path, { method: 'POST', body });

export const ERROR_LABEL: Record<string, string> = {
  unauthenticated: '인증 실패 (401)', forbidden: '권한 없음 (403)', not_found: '리소스 없음 (404)', conflict: '충돌 (409)', invalid: '검증 실패 (422)',
  network: '네트워크 오류', timeout: '시간 초과', not_served: 'API 미지원', read_only: '읽기 전용 모드', confirm_required: '확인 필요', server_error: 'API 서버 오류 (5xx)',
  gone: '만료됨 (410)', throttled: '요청 제한 (429)', unauthorized: 'KAC 로그인 필요', csrf: '요청 차단 (CSRF)', config: 'kubeconfig/자격 증명 오류', yaml_invalid: 'YAML 오류', masked_secret: '마스킹된 값', drain_blocked: 'drain 불가', unsupported: '지원하지 않음',
};
