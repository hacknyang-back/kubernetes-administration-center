// One way to run a write: errors keep their category; 428 confirm_required → typed-name prompt → retry.
import { useState, type ReactNode } from 'react';
import { post, ApiError, ERROR_LABEL } from './api.ts';
import { useApp } from './state.tsx';
import { Modal, ConfirmName, Kubectl, ErrorBox } from '../components/ui.tsx';
import { AlertTriangle } from 'lucide-react';

export type RunResult = { ok: boolean; data?: any; error?: ApiError };

export function useRunner() {
  const { toast } = useApp();
  const [ask, setAsk] = useState<{ name: string; path: string; body: any; label: string; resolve: (r: RunResult) => void } | null>(null);
  const [typed, setTyped] = useState('');
  const [last, setLast] = useState<{ label: string; data?: any; error?: ApiError } | null>(null);

  const exec = async (path: string, body: any, label: string): Promise<RunResult> => {
    try {
      const data = await post(path, body);
      setLast({ label, data });
      const warnings = data?.warnings ?? data?.results?.flatMap((r: any) => r.warnings ?? []) ?? [];
      toast({ kind: warnings.length ? 'warn' : 'ok', title: `${label} ${body?.dryRun ? '미리보기(dry-run) 통과' : '완료'}`, body: warnings.length ? `API 서버 경고: ${warnings.join(' / ')}` : undefined });
      return { ok: true, data };
    } catch (e: any) {
      if (e instanceof ApiError && e.code === 'confirm_required') {
        const name = /"([^"]+)"/.exec(e.message)?.[1] ?? '';
        setTyped('');
        return new Promise((resolve) => setAsk({ name, path, body, label, resolve }));
      }
      setLast({ label, error: e });
      toast({ kind: 'err', title: `${label} 실패 — ${ERROR_LABEL[e.code] ?? e.code}`, body: e.message });
      return { ok: false, error: e };
    }
  };

  const modal: ReactNode = ask && (
    <Modal title={<span className="row"><AlertTriangle color="var(--warn)" />{ask.label} 확인</span>} onClose={() => { ask.resolve({ ok: false }); setAsk(null); }}
      footer={<><button className="btn" onClick={() => { ask.resolve({ ok: false }); setAsk(null); }}>취소</button>
        <button className="btn danger solid" disabled={typed !== ask.name} onClick={async () => { const a = ask; setAsk(null); a.resolve(await exec(a.path, { ...a.body, confirm: typed }, a.label)); }}>실행</button></>}>
      <p>이 작업은 되돌리기 어렵거나 영향 범위가 큽니다 (삭제·drain·replicas 0·클러스터 범위·시스템 네임스페이스·RBAC).</p>
      <ConfirmName name={ask.name} value={typed} onChange={setTyped} />
    </Modal>
  );

  const resultPanel: ReactNode = last && (
    <div className="stack" style={{ gap: 6 }}>
      <div className="small muted">마지막 작업: {last.label}</div>
      {last.error ? <ErrorBox error={last.error} /> : <>
        {(last.data?.warnings ?? []).length > 0 && <div className="alert warn"><AlertTriangle /><div><div className="ttl">API 서버 경고 (예: Pod Security Admission)</div>{last.data.warnings.map((w: string) => <div key={w} className="small mono">{w}</div>)}</div></div>}
        <Kubectl k={last.data?.kubectl} />
      </>}
    </div>
  );
  return { exec, modal, resultPanel, last };
}
