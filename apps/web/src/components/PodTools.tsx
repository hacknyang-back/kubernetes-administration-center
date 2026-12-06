// Pod 안에서 직접 확인하기: 한 번 실행하는 명령(exec), 연결성 검사, port-forward. 모두 관리 모드 + 감사 기록.
import { useState } from 'react';
import { TerminalSquare, Radar, Cable, Play, Square, ExternalLink } from 'lucide-react';
import { post } from '../lib/api.ts';
import { useApp, useFetch } from '../lib/state.tsx';
import { Cmd, ErrorBox, Health, Src, ConfirmName } from './ui.tsx';

/** Split a command line like a shell would for plain words and '…' / "…" quotes (no expansion). */
export function splitArgs(line: string): string[] {
  const out: string[] = []; let cur = '', q: string | null = null, has = false;
  for (const ch of line) {
    if (q) { if (ch === q) q = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (cur || has) out.push(cur); cur = ''; has = false; continue; }
    cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

const PRESETS = ['hostname', 'cat /etc/resolv.conf', 'env', 'ls /'];
type Tab = 'exec' | 'net' | 'pf';

export function PodTools({ o }: { o: any }) {
  const app = useApp(); const admin = app.session?.mode === 'admin';
  const ns = o.metadata.namespace, name = o.metadata.name;
  const containers: string[] = (o.spec?.containers ?? []).map((c: any) => c.name);
  const [tab, setTab] = useState<Tab>('exec');
  const [c, setC] = useState(containers[0]);
  const running = o.status?.phase === 'Running';
  return (
    <div className="podtools">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div className="tabs" role="tablist" aria-label="Pod 안에서 확인">
          {([['exec', '명령 실행', TerminalSquare], ['net', '연결 검사', Radar], ['pf', '포트 포워딩', Cable]] as const).map(([k, l, I]) => <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}><I size={14} aria-hidden />{l}</button>)}
        </div>
        {containers.length > 1 && <select className="input sm" value={c} onChange={(e) => setC(e.target.value)} aria-label="컨테이너">{containers.map((n) => <option key={n}>{n}</option>)}</select>}
      </div>
      {!running && <div className="small muted">Pod가 Running이 아니어서 컨테이너 안에서 실행할 수 없습니다 (phase {o.status?.phase}).</div>}
      {running && !admin && <div className="alert info"><div className="small">컨테이너 안에서 명령을 실행하는 기능이라 <b>관리 모드</b>에서만 동작합니다. 실행 내역은 감사 기록에 남고, 출력은 남지 않습니다.</div></div>}
      {tab === 'exec' && <ExecPanel ns={ns} name={name} c={c} enabled={running && admin} />}
      {tab === 'net' && <NetPanel ns={ns} name={name} c={c} enabled={running && admin} />}
      {tab === 'pf' && <PfPanel o={o} enabled={running && admin} />}
    </div>
  );
}

/** Calls an endpoint and, when the server asks for the typed name (kube-system), retries with it. */
function useGuarded() {
  const [need, setNeed] = useState<{ name: string; retry: (confirm: string) => void } | null>(null);
  const [typed, setTyped] = useState('');
  const call = async <T,>(path: string, body: any, name: string, onOk: (r: T) => void, onErr: (e: any) => void) => {
    try { onOk(await post<T>(path, body)); setNeed(null); }
    catch (e: any) { if (e.code === 'confirm_required') { setTyped(''); setNeed({ name, retry: (confirm) => call(path, { ...body, confirm }, name, onOk, onErr) }); } else onErr(e); }
  };
  const ui = need && <div className="stack" style={{ gap: 6 }}><ConfirmName name={need.name} value={typed} onChange={setTyped} note="kube-system의 Pod 안에서 실행합니다." /><div className="row"><button className="btn danger sm" disabled={typed !== need.name} onClick={() => need.retry(typed)}>확인하고 실행</button><button className="btn sm" onClick={() => setNeed(null)}>취소</button></div></div>;
  return { call, ui };
}

function ExecPanel({ ns, name, c, enabled }: { ns: string; name: string; c: string; enabled: boolean }) {
  const [line, setLine] = useState('hostname'); const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const g = useGuarded();
  const argv = splitArgs(line);
  const run = () => { setBusy(true); setErr(null); g.call('/exec', { namespace: ns, name, container: c, command: argv }, name, (r) => { setRes(r); setBusy(false); }, (e) => { setErr(e); setBusy(false); }); };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row"><span className="mono small">$</span><input className="input mono grow" value={line} onChange={(e) => setLine(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && enabled && argv.length && run()} aria-label="실행할 명령" placeholder="예: cat /etc/resolv.conf" />
        <button className="btn primary sm" disabled={!enabled || !argv.length || busy} onClick={run}><Play />{busy ? '실행 중…' : '실행'}</button></div>
      <div className="row small">{PRESETS.map((p) => <button key={p} className="chip" onClick={() => setLine(p)}>{p}</button>)}<span className="muted">· 셸 문법(파이프, $변수)은 <code>sh -c '…'</code>로 감싸세요. 대화형(TTY) 셸은 지원하지 않습니다.</span></div>
      {g.ui}<ErrorBox error={err} what="명령 실행" />
      {res && <div className="stack" style={{ gap: 4 }}>
        <div className="row small"><Health h={res.exitCode === 0 ? 'ok' : 'err'}>{res.exitCode === null ? res.status : `exit ${res.exitCode}`}</Health><span className="muted">{res.ms}ms · 컨테이너 {res.container}</span><Src s="observed" />{res.truncated && <span className="badge h-warn">64KB에서 잘림</span>}</div>
        {(res.stdout || res.stderr) ? <pre className="term small">{res.stdout}{res.stderr && <span className="err-text">{res.stderr}</span>}</pre> : <div className="small muted">출력 없음</div>}
        {res.exitCode === 127 && <div className="small muted">명령을 찾을 수 없습니다. 최소 이미지(distroless 등)에는 셸·도구가 없을 수 있습니다 — <code>kubectl debug</code>의 임시 컨테이너가 대안입니다.</div>}
        {res.message && res.exitCode !== 0 && <div className="small muted">{res.message}</div>}
      </div>}
      <Cmd cmd={`kubectl exec ${name} -n ${ns} -c ${c} -- ${argv.map((a) => (/[\s'"$|&;]/.test(a) ? `'${a.replace(/'/g, `'\\''`)}'` : a)).join(' ')}`} />
      <div className="small muted">출력에는 환경 변수 속 비밀 값이 그대로 보일 수 있습니다. KAC는 출력을 저장하지 않습니다.</div>
    </div>
  );
}

function NetPanel({ ns, name, c, enabled }: { ns: string; name: string; c: string; enabled: boolean }) {
  const svcs = useFetch<any>(`/list?gvr=core/v1/services&namespace=${encodeURIComponent(ns)}`, [ns]);
  const [host, setHost] = useState(''); const [port, setPort] = useState('80');
  const [res, setRes] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  const g = useGuarded();
  const pick = (v: string) => { const s = (svcs.data?.items ?? []).find((x: any) => x.metadata.name === v); if (!s) return; setHost(`${s.metadata.name}.${ns}.svc.cluster.local`); setPort(String(s.spec?.ports?.[0]?.port ?? 80)); };
  const run = () => { setBusy(true); setErr(null); setRes(null); g.call('/netcheck', { src: { namespace: ns, name, container: c }, host: host.trim(), port: +port }, name, (r) => { setRes(r); setBusy(false); }, (e) => { setErr(e); setBusy(false); }); };
  const MEAN: Record<string, [string, string, string]> = {
    open: ['ok', 'TCP 연결 성공', '이 Pod에서 대상까지 실제로 연결됐습니다. (HTTP 응답 내용은 확인하지 않음)'],
    closed: ['err', 'TCP 연결 실패', 'NetworkPolicy 차단, 대상이 해당 포트에서 듣지 않음, DNS 이름 해석 실패, 엔드포인트 없음 중 하나입니다. 토폴로지의 "트래픽 따라가기"로 어느 단계인지 확인하세요.'],
    'no-tool': ['warn', '검사 도구 없음', '이 컨테이너 이미지에는 nc·bash·wget·curl이 없습니다. 같은 네임스페이스·라벨의 다른 Pod에서 검사하세요.'],
    'exec-failed': ['warn', '실행 실패', ''],
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="small">이 Pod <b>안에서</b> 대상 주소로 TCP 연결을 시도합니다 <Src s="observed" />. 이미지에 있는 도구(nc → bash → wget → curl)만 쓰며 아무것도 설치하지 않습니다.</div>
      <div className="row">
        <select className="input sm" value="" onChange={(e) => pick(e.target.value)} aria-label="Service에서 고르기"><option value="">Service에서 고르기…</option>{(svcs.data?.items ?? []).map((s: any) => <option key={s.metadata.name} value={s.metadata.name}>{s.metadata.name}</option>)}</select>
        <input className="input mono grow" value={host} onChange={(e) => setHost(e.target.value)} placeholder="web.kac-demo.svc.cluster.local 또는 10.96.0.20" aria-label="대상 주소" />
        <input className="input mono" style={{ width: 90 }} value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} aria-label="포트" />
        <button className="btn primary sm" disabled={!enabled || !host.trim() || !port || busy} onClick={run}><Radar />{busy ? '검사 중…' : '검사'}</button>
      </div>
      {g.ui}<ErrorBox error={err} what="연결 검사" />
      {res && <div className={`alert ${MEAN[res.result][0]}`}><div><div className="ttl">{MEAN[res.result][1]} <span className="small muted">{res.host}:{res.port} · {res.tool ?? '—'} · {res.ms}ms</span></div><div className="small">{MEAN[res.result][2] || res.detail}</div></div></div>}
      <div className="small muted">UDP(DNS 53/UDP 등)는 연결 개념이 없어 이 방식으로 판정할 수 없습니다. 이름 해석은 "명령 실행"에서 <code>nslookup</code>이나 <code>getent hosts</code>로 확인하세요.</div>
    </div>
  );
}

function PfPanel({ o, enabled }: { o: any; enabled: boolean }) {
  const ports: { port: number; name?: string }[] = (o.spec?.containers ?? []).flatMap((c: any) => (c.ports ?? []).filter((p: any) => (p.protocol ?? 'TCP') === 'TCP').map((p: any) => ({ port: p.containerPort, name: p.name })));
  const [port, setPort] = useState(String(ports[0]?.port ?? 80));
  const list = useFetch<any>('/portforwards', []);
  const [err, setErr] = useState<any>(null);
  const mine = (list.data?.forwards ?? []).filter((f: any) => f.namespace === o.metadata.namespace && f.pod === o.metadata.name);
  const start = async () => { setErr(null); try { await post('/portforward', { namespace: o.metadata.namespace, name: o.metadata.name, port: +port }); list.refresh(); } catch (e) { setErr(e); } };
  const stop = async (id: string) => { await post('/portforward/stop', { id }).catch(setErr); list.refresh(); };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="small">KAC 서버가 있는 컴퓨터의 <code>127.0.0.1</code>에 임시 포트를 열고, 그 포트로 들어온 연결을 Pod의 포트로 전달합니다 <Src s="observed" />. 브라우저가 KAC와 같은 컴퓨터에 있을 때 바로 열 수 있습니다.</div>
      <div className="row">
        {ports.length > 0 && <select className="input sm" value="" onChange={(e) => e.target.value && setPort(e.target.value)} aria-label="컨테이너 포트"><option value="">선언된 포트…</option>{ports.map((p) => <option key={p.port} value={p.port}>{p.port}{p.name ? ` (${p.name})` : ''}</option>)}</select>}
        <input className="input mono" style={{ width: 90 }} value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} aria-label="Pod 포트" />
        <button className="btn primary sm" disabled={!enabled || !port} onClick={start}><Cable />포워딩 시작</button>
      </div>
      <ErrorBox error={err} what="포트 포워딩" />
      {mine.map((f: any) => <div key={f.id} className="row pf-row"><Health h="ok">열림</Health><a className="mono" href={`http://127.0.0.1:${f.localPort}/`} target="_blank" rel="noreferrer">127.0.0.1:{f.localPort}<ExternalLink size={12} /></a><span className="small muted">→ Pod :{f.port} · 연결 {f.connections}회</span><span className="grow" /><button className="btn sm" onClick={() => stop(f.id)}><Square />중지</button></div>)}
      <Cmd cmd={`kubectl port-forward pod/${o.metadata.name} -n ${o.metadata.namespace} :${port}`} />
      <div className="small muted">KAC를 다시 시작하거나 클러스터 연결을 바꾸면 모든 포워딩이 닫힙니다. 최대 10개.</div>
    </div>
  );
}
