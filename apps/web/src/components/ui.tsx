import { useState, type ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info, CircleDashed, Eye, Calculator, Lightbulb, Copy, ExternalLink, HelpCircle, Loader2, X } from 'lucide-react';
import { ApiError, ERROR_LABEL } from '../lib/api.ts';
import { useApp } from '../lib/state.tsx';
import { CubeMascot } from './Cube.tsx';
import { REFS } from '../../../../packages/core/refs.ts';

export type HealthT = 'ok' | 'warn' | 'err' | 'info' | 'idle' | 'unknown';
const HICON = { ok: CheckCircle2, warn: AlertTriangle, err: XCircle, info: Info, idle: CircleDashed, unknown: HelpCircle };
const HTEXT = { ok: '정상', warn: '주의', err: '오류', info: '정보', idle: '대기', unknown: '미확인' };

/** Status = color + icon + text. */
export function Health({ h, children }: { h?: HealthT | string; children?: ReactNode }) {
  const k = (h ?? 'unknown') as HealthT; const I = HICON[k] ?? HelpCircle;
  return <span className={`badge h-${k}`}><I aria-hidden />{children ?? HTEXT[k]}</span>;
}

/** Data source tag: 관찰값 / 파생값 / 개념 도식 / 미확인 */
export function Src({ s, title }: { s: 'observed' | 'derived' | 'concept' | 'unknown'; title?: string }) {
  const m = { observed: [Eye, '관찰'], derived: [Calculator, '파생'], concept: [Lightbulb, '개념'], unknown: [HelpCircle, '미확인'] } as const;
  const [I, t] = m[s];
  return <span className={`src ${s}`} title={title ?? { observed: 'Kubernetes API에서 직접 읽은 값', derived: 'KAC가 관찰값으로 계산한 값', concept: '교육용 개념 도식 (실제 관찰 아님)', unknown: '확인할 수 없음' }[s]}><I aria-hidden />{t}</span>;
}
export function SourceLegend({ concept = true }: { concept?: boolean }) {
  return (
    <div className="legend" aria-label="데이터 출처 범례">
      <span><span className="ln" />관찰값 (API에서 읽음)</span>
      <span><span className="ln derived" />파생값 (KAC 계산)</span>
      {concept && <span><span className="ln concept" />개념 도식 (실제 경로 아님)</span>}
    </div>
  );
}

export function Card({ title, actions, children, className = '', id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={`card ${className}`} id={id}>
      {(title || actions) && <div className="card-h">{typeof title === 'string' ? <h3>{title}</h3> : title}{actions}</div>}
      <div className="card-b">{children}</div>
    </section>
  );
}

export function ErrorBox({ error, what }: { error: any; what?: string }) {
  if (!error) return null;
  const e = error as ApiError;
  const label = ERROR_LABEL[e.code] ?? e.code ?? '오류';
  const hint = e.code === 'forbidden' ? '현재 자격 증명에 이 작업 권한이 없습니다. "권한 조회" 화면에서 확인하세요.'
    : e.code === 'network' || e.code === 'timeout' ? 'API 서버 주소·네트워크·VPN을 확인하세요.'
    : e.code === 'unauthenticated' ? '토큰·인증서가 만료되었거나 잘못되었습니다. kubeconfig를 확인하세요.'
    : e.code === 'not_served' ? '이 클러스터에 해당 API(또는 CRD)가 설치되어 있지 않습니다.' : null;
  return (
    <div className="alert err" role="alert"><XCircle />
      <div><div className="ttl">{what ? `${what} — ` : ''}{label}{e.k8sStatus ? ` · HTTP ${e.k8sStatus}` : ''}</div><div className="mono small">{e.message}</div>{hint && <div className="small muted">{hint}</div>}</div>
    </div>
  );
}

export const Loading = ({ text = '불러오는 중…' }: { text?: string }) => <div className="skeleton row"><Loader2 className="spin" size={16} /> {text}</div>;

export function Empty({ title, children, mood = 'calm' }: { title: string; children?: ReactNode; mood?: 'calm' | 'alert' | 'happy' }) {
  return <div className="empty"><CubeMascot size={80} mood={mood} /><div style={{ fontWeight: 650, color: 'var(--text-2)' }}>{title}</div>{children && <div className="small" style={{ marginTop: 4 }}>{children}</div>}</div>;
}

export function Cmd({ cmd }: { cmd: string }) {
  const { toast } = useApp();
  return (
    <div className="cmd"><span className="p">$</span><code>{cmd}</code>
      <button title="복사" aria-label="명령 복사" onClick={() => navigator.clipboard?.writeText(cmd).then(() => toast({ kind: 'ok', title: '복사됨' }))}><Copy size={14} /></button>
    </div>
  );
}
export function Kubectl({ k, title = '동등한 kubectl 명령' }: { k?: { run: string[]; verify: string[] } | null; title?: string }) {
  if (!k) return null;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="small muted">{title}</div>
      {k.run.map((c) => <Cmd key={c} cmd={c} />)}
      {k.verify.length > 0 && <><div className="small muted">결과 확인</div>{k.verify.map((c) => <Cmd key={c} cmd={c} />)}</>}
    </div>
  );
}

export function Refs({ ids }: { ids: string[] }) {
  const list = ids.map((id) => REFS[id]).filter(Boolean);
  if (!list.length) return null;
  return <div className="row small">{list.map((r) => <a key={r.url} href={r.url} target="_blank" rel="noreferrer" className="row" style={{ gap: 3 }}><ExternalLink size={12} />{r.title}</a>)}</div>;
}

/** Concept explanation; hidden in 운영(ops) density. */
export function Learn({ children, refs }: { children: ReactNode; refs?: string[] }) {
  return <div className="learn learn-only"><div>{children}</div>{refs && <div style={{ marginTop: 6 }}><Refs ids={refs} /></div>}</div>;
}

export function Modal({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="modal-bg" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="mh"><h2>{title}</h2><button className="btn sm" onClick={onClose} aria-label="닫기"><X /></button></div>
        <div className="mb">{children}</div>
        {footer && <div className="mf">{footer}</div>}
      </div>
    </div>
  );
}

/** Typed-name confirmation for high-impact actions. */
export function ConfirmName({ name, value, onChange, note }: { name: string; value: string; onChange: (v: string) => void; note?: string }) {
  return (
    <label className="f" style={{ marginTop: 10 }}>
      <span>영향이 큰 작업입니다. 확인을 위해 <b className="mono" style={{ color: 'var(--text)' }}>{name}</b> 을(를) 입력하세요.{note ? ` ${note}` : ''}</span>
      <input className="input mono" value={value} onChange={(e) => onChange(e.target.value)} autoFocus aria-label="확인용 이름 입력" />
    </label>
  );
}

/** Button that is disabled with a visible reason when read-only or RBAC forbids it. */
export function ActionButton({ verb, group, resource, onClick, children, className = 'btn', dryRunOk = false, title }: { verb: string; group: string; resource: string; onClick: () => void; children: ReactNode; className?: string; dryRunOk?: boolean; title?: string }) {
  const { session, can } = useApp();
  const allowed = can(verb, group, resource);
  const ro = session?.mode !== 'admin' && !dryRunOk;
  const reason = allowed === false ? `권한 없음: ${verb} ${group || 'core'}/${resource}` : ro ? '읽기 전용 모드 — 상단에서 관리 모드로 전환' : allowed === null ? '권한을 확인하지 못함 (실행 시 서버가 판단)' : '';
  return <button className={className} onClick={onClick} disabled={allowed === false || ro} title={title ?? reason} aria-description={reason || undefined}>{children}</button>;
}

export function Diff({ lines }: { lines: { op: string; text: string }[] }) {
  const [all, setAll] = useState(false);
  const changed = lines.some((l) => l.op !== ' ');
  if (!changed) return <div className="alert info"><Info /><div>변경 사항 없음 — 적용해도 객체가 바뀌지 않습니다.</div></div>;
  // collapse long unchanged runs
  const out: ReactNode[] = []; let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!all && l.op === ' ') {
      let j = i; while (j < lines.length && lines[j].op === ' ') j++;
      const run = j - i;
      if (run > 7) { for (let k = i; k < i + 3; k++) out.push(<div key={k}>  {lines[k].text}</div>); out.push(<div key={'g' + i} className="gap">  … {run - 6}줄 동일 …</div>); for (let k = j - 3; k < j; k++) out.push(<div key={k}>  {lines[k].text}</div>); i = j; continue; }
    }
    out.push(<div key={i} className={l.op === '+' ? 'add' : l.op === '-' ? 'del' : ''}>{l.op} {l.text}</div>); i++;
  }
  return <div><div className="diff">{out}</div><button className="btn sm" style={{ marginTop: 6 }} onClick={() => setAll(!all)}>{all ? '변경 부분만' : '전체 보기'}</button></div>;
}

export function Toasts() {
  const { toasts } = useApp();
  return <div className="toast-wrap" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`alert ${t.kind}`} style={{ boxShadow: 'var(--shadow)' }}>{t.kind === 'ok' ? <CheckCircle2 /> : t.kind === 'err' ? <XCircle /> : t.kind === 'warn' ? <AlertTriangle /> : <Info />}<div><div className="ttl">{t.title}</div>{t.body && <div className="small">{t.body}</div>}</div></div>)}</div>;
}

export function age(ts?: string) {
  if (!ts) return '—';
  const s = Math.max(0, (Date.now() - Date.parse(ts)) / 1000);
  return s < 120 ? `${Math.floor(s)}s` : s < 7200 ? `${Math.floor(s / 60)}m` : s < 172800 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
}
export const fmtTime = (ts?: string) => (ts ? new Date(ts).toLocaleString('ko-KR', { hour12: false }) : '—');
