// Cluster topology from real objects: Control Plane, nodes, agents, Pods by namespace, Services (virtual),
// with an overlay for Service→endpoint links and an animated Pod→Service trace (/api/trace).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Server, Cpu, Waypoints, Network, Shield, Route, Play, RotateCcw, ExternalLink, Share2, Crown, Globe } from 'lucide-react';
import { useApp, useFetch } from '../lib/state.tsx';
import { api, post } from '../lib/api.ts';
import { Card, ErrorBox, Loading, Health, Src, SourceLegend, Learn } from '../components/ui.tsx';

type NetPod = { name: string; namespace: string; node: string | null; status: string; health: string; role: string; owner: string | null; restarts: number; ips: { value: string[] }; hostNetwork: boolean; ingressIsolated: boolean; egressIsolated: boolean; policies: { value: string[] } };
const ROLE_LABEL: Record<string, string> = { 'control-plane': 'Control Plane 구성 요소', 'node-agent': '노드 에이전트', cni: 'CNI', dns: 'DNS', addon: '애드온', workload: '워크로드' };
const nsHue = (ns: string) => { let h = 0; for (const c of ns) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const short = (n: string) => n.length > 22 ? n.slice(0, 10) + '…' + n.slice(-9) : n;

export function Topology({ q }: { q: URLSearchParams }) {
  const app = useApp();
  const { data, error, loading } = useFetch<any>('/network', [], { gvr: 'core/v1/pods' });
  const [sel, setSel] = useState<{ kind: 'pod' | 'svc' | 'node'; id: string } | null>(null);
  const [problems, setProblems] = useState(false);
  const [showSystem, setShowSystem] = useState(true);
  const [showIso, setShowIso] = useState(true);
  const [src, setSrc] = useState(q.get('src') ?? ''); const [svc, setSvc] = useState(q.get('svc') ?? '');
  const [trace, setTrace] = useState<any>(null); const [hop, setHop] = useState(0); const [terr, setTerr] = useState<any>(null);
  const box = useRef<HTMLDivElement>(null);
  const [pts, setPts] = useState<Record<string, { x: number; y: number }>>({});

  const pods: NetPod[] = data?.pods ?? [];
  const services: any[] = (data?.services ?? []).filter((s: any) => showSystem || s.namespace !== 'kube-system');
  const nodes: any[] = [...(data?.nodes ?? [])].sort((a, b) => +b.roles.includes('control-plane') - +a.roles.includes('control-plane') || a.name.localeCompare(b.name));
  const dimmed = (p: NetPod) => (app.ns && p.namespace !== app.ns) || (problems && p.health === 'ok');

  // measure anchors for the overlay after layout
  const measure = () => {
    const c = box.current; if (!c) return;
    const base = c.getBoundingClientRect(); const out: Record<string, { x: number; y: number }> = {};
    c.querySelectorAll<HTMLElement>('[data-anchor]').forEach((el) => { const r = el.getBoundingClientRect(); out[el.dataset.anchor!] = { x: r.left - base.left + r.width / 2, y: r.top - base.top + r.height / 2 }; });
    setPts(out);
  };
  useLayoutEffect(measure, [data, sel, showSystem, problems, trace, app.ns]);
  useEffect(() => { const c = box.current; if (!c) return; const ro = new ResizeObserver(measure); ro.observe(c); return () => ro.disconnect(); }, [data]);

  // trace playback
  useEffect(() => { if (!trace) return; setHop(0); const h = setInterval(() => setHop((i) => (i + 1 < trace.hops.length ? i + 1 : i)), 1300); return () => clearInterval(h); }, [trace]);
  const runTrace = async (endpoint?: string) => {
    setTerr(null);
    try { const t = await api(`/trace?src=${encodeURIComponent(src)}&svc=${encodeURIComponent(svc)}${endpoint ? `&endpoint=${encodeURIComponent(endpoint)}` : ''}`); if (t.error) throw new Error(t.error); setTrace(t); }
    catch (e) { setTerr(e); setTrace(null); }
  };
  useEffect(() => { if (data && q.get('src') && q.get('svc')) runTrace(); }, [!!data]);

  const selSvc = sel?.kind === 'svc' ? services.find((s) => `${s.namespace}/${s.name}` === sel.id) : null;
  const selPod = sel?.kind === 'pod' ? pods.find((p) => `${p.namespace}/${p.name}` === sel.id) : null;
  const tracePts = useMemo(() => (trace?.hops ?? []).map((h: any) => pts[h.anchor]).filter(Boolean) as { x: number; y: number }[], [trace, pts]);
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => `M${a.x},${a.y} C${a.x},${(a.y + b.y) / 2} ${b.x},${(a.y + b.y) / 2} ${b.x},${b.y}`;
  const hopPts = (trace?.hops ?? []).slice(0, hop + 1).map((h: any) => pts[h.anchor]).filter(Boolean);
  const pathOf = (ps: { x: number; y: number }[]) => ps.slice(1).map((b, i) => { const a = ps[i]; const mx = (a.x + b.x) / 2, bend = Math.min(60, Math.abs(a.x - b.x) / 4 + 20); return `${i ? '' : `M${a.x},${a.y} `}Q${mx},${Math.min(a.y, b.y) - bend} ${b.x},${b.y}`; }).join(' ');

  return (
    <div className="page wide">
      <div className="page-head"><div className="title"><h1>클러스터 토폴로지</h1><p>API에서 읽은 노드·Pod·Service를 실제 배치대로 그립니다. Service를 누르면 엔드포인트로 가는 연결이, "트래픽 따라가기"를 실행하면 요청 경로가 애니메이션으로 표시됩니다.</p></div></div>
      <ErrorBox error={error} what="네트워크 정보" />{loading && !data && <Loading />}
      {data && <>
        <div className="topo-bar">
          <label className="check"><input type="checkbox" checked={problems} onChange={(e) => setProblems(e.target.checked)} />문제 있는 Pod만 강조</label>
          <label className="check"><input type="checkbox" checked={showIso} onChange={(e) => setShowIso(e.target.checked)} />NetworkPolicy 격리 표시</label>
          <label className="check"><input type="checkbox" checked={showSystem} onChange={(e) => setShowSystem(e.target.checked)} />시스템 Pod·Service 표시</label>
          {app.ns && <span className="small muted">네임스페이스 <b>{app.ns}</b> 외 Pod는 흐리게 표시</span>}
          <span className="grow" /><SourceLegend />
        </div>
        <div className="topo-layout">
          <div className="topo" ref={box}>
            <div className="topo-nodes">
              {nodes.map((n) => <NodeBox key={n.name} n={n} pods={pods.filter((p) => p.node === n.name && (showSystem || p.role === 'workload'))} dimmed={dimmed} sel={sel} onSel={setSel} showIso={showIso} trace={trace} />)}
            </div>
            {pods.some((p) => !p.node) && <div className="topo-unsched"><b className="small">노드 미배정 (Pending)</b><div className="tpods">{pods.filter((p) => !p.node).map((p) => <PodDot key={p.namespace + p.name} p={p} dim={dimmed(p)} sel={sel} onSel={setSel} showIso={showIso} />)}</div></div>}
            <div className="topo-svcs" aria-label="Service 네트워크">
              <div className="small"><b>Service 네트워크 (가상 IP)</b> — ClusterIP는 NIC가 아니라 kube-proxy/CNI 규칙으로만 존재합니다 · {data.serviceCIDRs?.length ? <>Service CIDR <code>{data.serviceCIDRs.join(', ')}</code> <Src s="observed" /></> : 'Service CIDR 미확인'}</div>
              <div className="svc-row">{services.map((s) => {
                const id = `${s.namespace}/${s.name}`; const r = s.readyCount.value; const on = sel?.kind === 'svc' && sel.id === id;
                return <button key={id} data-anchor={`svc:${id}`} className={`tsvc ${on ? 'on' : ''} ${app.ns && s.namespace !== app.ns ? 'dim' : ''} ${trace?.hops?.[hop]?.anchor === `svc:${id}` ? 'pulse' : ''}`} onClick={() => setSel(on ? null : { kind: 'svc', id })}>
                  <span className="mono">{s.name}</span><small>{s.type} · {s.clusterIPs.value[0] ?? 'None'}</small><Health h={r > 0 ? 'ok' : s.selector ? 'err' : 'idle'}>{r}/{s.endpoints.length}</Health>
                </button>;
              })}</div>
            </div>
            <svg className="topo-overlay" aria-hidden>
              {selSvc && selSvc.endpoints.map((e: any) => { const a = pts[`svc:${selSvc.namespace}/${selSvc.name}`], b = pts[`pod:${selSvc.namespace}/${e.pod}`]; return a && b ? <path key={e.pod} d={curve(a, b)} className={`ep-line ${e.ready ? '' : 'nr'}`} /> : null; })}
              {tracePts.length > 1 && <path d={pathOf(tracePts)} className="trace-all" />}
              {hopPts.length > 1 && <path d={pathOf(hopPts)} className={`trace-done ${trace?.hops?.[hop]?.ok === false ? 'fail' : ''}`} />}
              {hopPts.length > 0 && (() => { const a = hopPts[Math.max(0, hopPts.length - 2)], b = hopPts[hopPts.length - 1]; return <circle key={hop} r={7} className={`packet ${trace?.hops?.[hop]?.ok === false ? 'fail' : ''}`} cx={b.x} cy={b.y}><animate attributeName="cx" from={a.x} to={b.x} dur="0.8s" fill="freeze" /><animate attributeName="cy" from={a.y} to={b.y} dur="0.8s" fill="freeze" /></circle>; })()}
            </svg>
          </div>

          <div className="stack">
            <Card title={<div className="row"><Route size={16} /><h3>트래픽 따라가기</h3><Src s="derived" /></div>}>
              <label className="f small">출발 Pod<select className="input mono" value={src} onChange={(e) => setSrc(e.target.value)}><option value="">선택…</option>{pods.filter((p) => p.ips.value.length).map((p) => <option key={p.namespace + p.name} value={`${p.namespace}/${p.name}`}>{p.namespace}/{p.name}</option>)}</select></label>
              <label className="f small">대상 Service<select className="input mono" value={svc} onChange={(e) => setSvc(e.target.value)}><option value="">선택…</option>{(data.services ?? []).map((s: any) => <option key={s.namespace + s.name} value={`${s.namespace}/${s.name}`}>{s.namespace}/{s.name}</option>)}</select></label>
              <div className="row" style={{ marginTop: 6 }}><button className="btn primary sm" disabled={!src || !svc} onClick={() => runTrace()}><Play />따라가기</button>{trace && <button className="btn sm" onClick={() => setHop(0)}><RotateCcw />다시</button>}</div>
              <ErrorBox error={terr} what="경로 계산" />
              {trace && <>
                <div className={`alert ${trace.result === 'ok' ? 'ok' : 'warn'}`} style={{ marginTop: 8 }}><div className="small"><b>{({ ok: '도달 가능 (스펙 기준)', 'no-endpoints': 'Ready 엔드포인트 없음', 'policy-denied': 'NetworkPolicy가 차단', 'dns-blocked': 'DNS 질의가 차단됨', 'external-name': '외부 이름(CNAME)', 'not-found': '대상 없음' } as any)[trace.result]}</b></div></div>
                <ol className="hops">{trace.hops.map((h: any, i: number) => <li key={h.id} className={`${i === hop ? 'cur' : ''} ${i > hop ? 'future' : ''} ${h.ok ? '' : 'bad'}`} onClick={() => setHop(i)}><div className="row"><b>{i + 1}. {h.title}</b><Src s={h.source} /></div><div className="small">{h.detail}</div></li>)}</ol>
                {trace.endpoints?.length > 1 && <div className="small">다른 엔드포인트로: {trace.endpoints.filter((e: any) => e.ready).map((e: any) => <button key={e.pod} className={`chip ${e.pod === trace.chosen ? 'on' : ''}`} onClick={() => runTrace(e.pod)}>{short(e.pod)}{e.sameNode ? ' (같은 노드)' : ''}{e.verdict && !e.verdict.allowed ? ' ⛔' : ''}</button>)}</div>}
                <div className="small muted" style={{ marginTop: 6 }}>패킷 캡처가 아니라 실제 객체(EndpointSlice, NetworkPolicy, kube-proxy 설정)로 계산한 경로입니다. CNI가 NetworkPolicy를 적용하지 않으면 차단되지 않을 수 있습니다.</div>
                {trace.port?.protocol === 'TCP' && <Measure src={src} svc={svc} port={trace.port.port} predicted={trace.result} />}
              </>}
            </Card>
            {selPod && <Card title={<div className="row"><h3 className="mono">{short(selPod.name)}</h3><Health h={selPod.health}>{selPod.status}</Health></div>}>
              <div className="kv"><dt>네임스페이스</dt><dd>{selPod.namespace}</dd><dt>역할</dt><dd>{ROLE_LABEL[selPod.role]} <Src s="derived" title="라벨·이름으로 분류" /></dd><dt>노드</dt><dd className="mono">{selPod.node ?? '—'}</dd><dt>Pod IP</dt><dd className="mono">{selPod.ips.value.join(', ') || '—'}{selPod.hostNetwork ? ' (hostNetwork)' : ''}</dd><dt>소유자</dt><dd className="mono small">{selPod.owner ?? '없음'}</dd><dt>재시작</dt><dd>{selPod.restarts}</dd><dt>NetworkPolicy</dt><dd className="small">{selPod.policies.value.join(', ') || '선택하는 정책 없음 (모든 트래픽 허용)'}</dd></div>
              <div className="row" style={{ marginTop: 8 }}>
                <a className="btn sm" href={`#/o/core/v1/pods/${selPod.namespace}/${selPod.name}`}><ExternalLink />상세</a>
                <a className="btn sm" href={`#/graph?focus=${encodeURIComponent(`Pod/${selPod.namespace}/${selPod.name}`)}`}><Share2 />관계도</a>
                <button className="btn sm" onClick={() => setSrc(`${selPod.namespace}/${selPod.name}`)}><Route />여기서 출발</button>
              </div>
            </Card>}
            {selSvc && <Card title={<div className="row"><h3 className="mono">{selSvc.name}</h3><span className="small">{selSvc.type}</span></div>}>
              <div className="kv"><dt>ClusterIP</dt><dd className="mono">{selSvc.clusterIPs.value.join(', ') || 'None (Headless)'}</dd><dt>포트</dt><dd className="mono small">{selSvc.ports.map((p: any) => `${p.port}→${p.targetPort}${p.nodePort ? ` (NodePort ${p.nodePort})` : ''}/${p.protocol}`).join(', ')}</dd><dt>DNS</dt><dd className="mono small">{selSvc.dns.value}</dd><dt>selector</dt><dd className="mono small">{selSvc.selector ? Object.entries(selSvc.selector).map(([k, v]) => `${k}=${v}`).join(',') : '없음 (수동 EndpointSlice)'}</dd></div>
              <p className="small">그림의 선: 실선 = ready 엔드포인트, 점선 = not ready <Src s="observed" /></p>
              <div className="row"><a className="btn sm" href={`#/o/core/v1/services/${selSvc.namespace}/${selSvc.name}`}><ExternalLink />상세</a><button className="btn sm" onClick={() => setSvc(`${selSvc.namespace}/${selSvc.name}`)}><Route />목적지로</button></div>
            </Card>}
            <Learn refs={['k8s-arch', 'k8s-components', 'k8s-virtual-ips', 'k8s-network-plugins']}>Control Plane 구성 요소(API Server, etcd, Scheduler, Controller Manager)는 kubeadm에서 static Pod로 보이지만 관리형 클러스터에서는 보이지 않을 수 있습니다. <b>kubelet</b>은 Pod가 아니라 노드의 프로세스라서, Node Ready 상태로만 간접 확인합니다.</Learn>
          </div>
        </div>
      </>}
    </div>
  );
}

function NodeBox({ n, pods, dimmed, sel, onSel, showIso, trace }: { n: any; pods: NetPod[]; dimmed: (p: NetPod) => boolean; sel: any; onSel: (s: any) => void; showIso: boolean; trace: any }) {
  const cp = n.roles.includes('control-plane');
  const groups = ['control-plane', 'node-agent', 'cni', 'dns', 'addon', 'workload'].map((r) => [r, pods.filter((p) => p.role === r)] as const).filter(([, l]) => l.length);
  const byNs = (l: readonly NetPod[]) => Object.entries(l.reduce((m: Record<string, NetPod[]>, p) => ((m[p.namespace] ??= []).push(p), m), {}));
  const hot = trace?.hops?.some((h: any) => h.anchor === `node:${n.name}`);
  return (
    <section className={`tnode ${cp ? 'cp' : ''} ${n.ready ? '' : 'down'} ${hot ? 'hot' : ''}`} aria-label={`노드 ${n.name}`}>
      <div className="tnode-h" data-anchor={`node:${n.name}`}>
        {cp ? <Crown size={15} aria-hidden /> : <Server size={15} aria-hidden />}<a className="mono" href={`#/o/core/v1/nodes/_/${n.name}`}><b>{n.name}</b></a>
        <Health h={n.ready ? 'ok' : 'err'}>{n.ready ? 'Ready' : 'NotReady'}</Health><span className="small muted">{n.roles.join(', ') || '역할 라벨 없음'}</span>
      </div>
      <div className="small mono muted">{n.internalIP.value.join(', ')} · Pod CIDR {n.podCIDRs.value.join(', ') || '미확인'}</div>
      <div className="tagents">
        <span className={`agent ${n.ready ? 'ok' : 'bad'}`} title="kubelet은 Pod가 아니라 노드 프로세스 — Node Ready 조건으로 간접 확인 (파생)"><Cpu aria-hidden />kubelet</span>
        {groups.filter(([r]) => r === 'node-agent' || r === 'cni').flatMap(([, l]) => l).map((p) => <span key={p.name} className={`agent ${p.health === 'ok' ? 'ok' : 'bad'}`} title={`${p.namespace}/${p.name} · ${p.status}`}>{p.role === 'cni' ? <Network aria-hidden /> : <Waypoints aria-hidden />}{p.role === 'cni' ? 'CNI ' + p.name.split('-')[0] : 'kube-proxy'}</span>)}
      </div>
      {groups.filter(([r]) => r !== 'node-agent' && r !== 'cni').map(([r, l]) => (
        <div key={r} className={`tgroup g-${r}`}>
          <div className="tg-h">{ROLE_LABEL[r]}</div>
          {r === 'workload' ? byNs(l).map(([ns, ps]) => <div key={ns} className="tns" style={{ ['--h' as any]: nsHue(ns) }}><span className="tns-l">{ns}</span><div className="tpods">{ps.map((p) => <PodDot key={p.name} p={p} dim={dimmed(p)} sel={sel} onSel={onSel} showIso={showIso} />)}</div></div>)
            : <div className="tpods">{l.map((p) => <PodDot key={p.name} p={p} dim={dimmed(p)} sel={sel} onSel={onSel} showIso={showIso} />)}</div>}
        </div>
      ))}
      {!pods.length && <div className="small muted">표시할 Pod 없음</div>}
    </section>
  );
}

function PodDot({ p, dim, sel, onSel, showIso }: { p: NetPod; dim: boolean; sel: any; onSel: (s: any) => void; showIso: boolean }) {
  const id = `${p.namespace}/${p.name}`; const on = sel?.kind === 'pod' && sel.id === id;
  const label = p.role === 'control-plane' ? p.name.replace(/-[^-]+$/, '') : short(p.name);
  return <button data-anchor={`pod:${id}`} className={`tpod h-${p.health} ${dim ? 'dim' : ''} ${on ? 'on' : ''}`} onClick={() => onSel(on ? null : { kind: 'pod', id })} title={`${id}\n${p.status}${p.ips.value.length ? `\nIP ${p.ips.value.join(', ')}` : ''}${p.owner ? `\n${p.owner}` : ''}`}>
    <span className="mono">{label}</span>{showIso && (p.ingressIsolated || p.egressIsolated) && <Shield size={12} aria-label="NetworkPolicy 격리" />}{p.hostNetwork && <Globe size={12} aria-label="hostNetwork" />}
  </button>;
}

/** Spec-based prediction next to an actual TCP attempt from the source pod (pods/exec, admin mode). */
function Measure({ src, svc, port, predicted }: { src: string; svc: string; port: number; predicted: string }) {
  const app = useApp(); const [r, setR] = useState<any>(null); const [err, setErr] = useState<any>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { setR(null); setErr(null); }, [src, svc, port]);
  const [ns, name] = src.split('/'); const [sns, sname] = svc.split('/');
  const run = async () => { setBusy(true); setErr(null); try { setR(await post('/netcheck', { src: { namespace: ns, name }, host: `${sname}.${sns}.svc.cluster.local`, port })); } catch (e) { setErr(e); } setBusy(false); };
  const agree = r && ((r.result === 'open') === (predicted === 'ok'));
  return (
    <div className="measure">
      <div className="row"><button className="btn sm" disabled={busy || app.session?.mode !== 'admin'} onClick={run} title={app.session?.mode !== 'admin' ? '관리 모드에서 사용할 수 있습니다 (Pod 안에서 명령 실행)' : ''}>{busy ? '측정 중…' : '실제로 연결해 보기'}</button><Src s="observed" /><span className="small muted">{app.session?.mode === 'admin' ? `${name} 안에서 ${sname}:${port}로 TCP 연결 시도` : '관리 모드 필요'}</span></div>
      <ErrorBox error={err} what="연결 검사" />
      {r && <div className={`alert ${r.result === 'open' ? 'ok' : r.result === 'closed' ? 'err' : 'warn'}`}><div className="small">
        <b>{({ open: '실측: 연결됨', closed: '실측: 연결 실패', 'no-tool': '실측 불가: 검사 도구 없음', 'exec-failed': '실측 불가: 실행 실패' } as any)[r.result]}</b> ({r.tool ?? '—'}, {r.ms}ms)
        {(r.result === 'open' || r.result === 'closed') && <div>{agree ? '스펙 기준 예측과 일치합니다.' : '스펙 기준 예측과 다릅니다 — CNI가 정책을 적용하지 않거나(예측보다 열림), 대상이 포트에서 듣지 않거나 노드·CNI 문제(예측보다 닫힘)일 수 있습니다.'}</div>}
        {r.detail && <div className="muted">{r.detail}</div>}
      </div></div>}
    </div>
  );
}
