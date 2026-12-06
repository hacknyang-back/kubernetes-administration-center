// Views for the 3차 lab engines: NetworkPolicy (real evaluator), RBAC (authorizer rules), Storage (concept sim).
import { useState } from 'react';
import { stringify, parse, parseAllDocuments } from 'yaml';
import { Play, Pause, StepForward, RotateCcw, Trash2, PenLine, Plus } from 'lucide-react';
import { evaluateFlows, explainVerdict, POLICY_LIBRARY, type NetpolLab, type NetpolAction } from '../../../../packages/core/netpol-lab.ts';
import { authorize, canI, rbacGraph, saIdentity, PROBES, RBAC_LIBRARY, type RbacLab, type RbacAction } from '../../../../packages/core/rbac.ts';
import { type StorageState, type StorageAction } from '../../../../packages/core/storage-sim.ts';
import { ActorChip } from './Sandbox.tsx';
import { Cmd, Src, Health } from './ui.tsx';

type LabProps<S, A> = { st: S; onAct: (a: A) => void; selected: string | null; onSelect: (id: string | null) => void };
const Verdict = ({ ok, children }: { ok: boolean; children?: any }) => <Health h={ok ? 'ok' : 'err'}>{children ?? (ok ? '허용' : '차단')}</Health>;

// ── NetworkPolicy
const POS: Record<string, [number, number]> = { 'shop/frontend': [80, 92], 'shop/backend': [240, 92], 'shop/db': [400, 92], 'monitoring/prometheus': [160, 262], 'kube-system/coredns': [400, 262] };
const BEND: Record<string, number> = { 'fe-db': -62, 'fe-dns': 0, 'be-dns': 0, 'mon-be': 0, 'fe-be': 0, 'be-db': 0 };
export function NetpolLabView({ st, onAct, selected, onSelect }: LabProps<NetpolLab, NetpolAction>) {
  const flows = evaluateFlows(st);
  const sel = flows.find((f) => f.id === selected);
  const [yamlText, setYaml] = useState(''); const [err, setErr] = useState('');
  const applied = new Set(st.policies.map((p) => p.metadata.name));
  const applyYaml = () => { try { const o = parse(yamlText); if (o?.kind !== 'NetworkPolicy') throw new Error('kind: NetworkPolicy 문서가 아닙니다'); onAct({ type: 'apply', policy: o }); setErr(''); } catch (e: any) { setErr(e.message); } };
  return (
    <div className="lab">
      <div className="stack" style={{ minWidth: 0 }}>
        <section className="card" aria-label="연결 그래프"><div className="card-h"><h3>연결 그래프</h3><div className="row"><Src s="derived" /><span className="small muted">선을 눌러 판정 이유 보기</span></div></div><div className="card-b">
          <svg className="np-graph" viewBox="0 0 480 320" role="group" aria-label="Pod 사이 연결, 초록은 허용 빨강은 차단" data-coach="flow">
            <defs>{['ok', 'err'].map((k) => <marker key={k} id={`np-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" className={`np-arrow ${k}`} /></marker>)}</defs>
            <rect x={14} y={30} width={452} height={110} rx={12} className="np-ns" /><text x={26} y={48} className="np-ns-t">namespace shop</text>
            <rect x={90} y={204} width={150} height={100} rx={12} className="np-ns" /><text x={102} y={222} className="np-ns-t">monitoring</text>
            <rect x={320} y={204} width={146} height={100} rx={12} className="np-ns" /><text x={332} y={222} className="np-ns-t">kube-system</text>
            {flows.map((f) => {
              const [x1, y1] = POS[f.src], [x2, y2] = POS[f.dst]; const b = BEND[f.id] ?? 0;
              const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len; const r = 30;
              const off = f.id === 'be-dns' ? 14 : f.id === 'fe-dns' ? -6 : 0;
              const sx = x1 + ux * r + off, sy = y1 + uy * r, ex = x2 - ux * (r + 4) + off, ey = y2 - uy * (r + 4);
              const mx = (sx + ex) / 2, my = (sy + ey) / 2 + b;
              const d = b ? `M${sx},${sy - 10} Q${mx},${my - 30} ${ex},${ey - 10}` : `M${sx},${sy} L${ex},${ey}`;
              return <g key={f.id} className={`np-edge ${f.allowed ? 'ok' : 'err'} ${selected === f.id ? 'sel' : ''}`} onClick={() => onSelect(f.id)} role="button" tabIndex={0} aria-label={`${f.label}: ${f.allowed ? '허용' : '차단'}`} onKeyDown={(e) => e.key === 'Enter' && onSelect(f.id)}>
                <path d={d} className="hit" /><path d={d} markerEnd={`url(#np-${f.allowed ? 'ok' : 'err'})`} className="ln" />
              </g>;
            })}
            {st.pods.map((p) => { const k = `${p.metadata.namespace}/${p.metadata.name}`; const [x, y] = POS[k]; const iso = st.policies.some((np) => np.metadata.namespace === p.metadata.namespace);
              return <g key={k} className="np-pod"><circle cx={x} cy={y} r={28} className={iso ? 'iso' : ''} /><text x={x} y={y + 4} textAnchor="middle">{p.metadata.name}</text><text x={x} y={y + 44} textAnchor="middle" className="np-lbl">{Object.entries(p.metadata.labels).slice(0, 1).map(([a, b]) => `${a}=${b}`)}</text></g>; })}
          </svg>
          <div className="legend small"><span><i className="sw ok" />허용</span><span><i className="sw err" />차단</span><span><i className="sw iso" />정책이 있는 네임스페이스의 Pod</span></div>
        </div></section>
        <section className="card"><div className="card-h"><h3>연결 표</h3><span className="small muted">목표: 레슨이 끝났을 때 원하는 상태</span></div><div className="card-b">
          <table className="t compact"><thead><tr><th>연결</th><th>현재</th><th>목표</th></tr></thead><tbody>
            {flows.map((f) => <tr key={f.id} className={`clickable ${selected === f.id ? 'sel' : ''}`} onClick={() => onSelect(f.id)}><td className="mono small">{f.label}</td><td><Verdict ok={f.allowed} /></td><td className="small nowrap">{f.want === 'allow' ? '허용' : '차단'}{(f.want === 'allow') === f.allowed ? ' ✓' : ''}</td></tr>)}
          </tbody></table>
        </div></section>
      </div>
      <div className="stack" style={{ minWidth: 0 }}>
        {sel && <section className="card sel-card" aria-label="선택한 연결"><div className="card-h"><h3 className="mono">{sel.label}</h3><Verdict ok={sel.allowed} /></div><div className="card-b">
          <p className="small">{explainVerdict(sel)}</p>
          <div className="kv"><dt>보내는 쪽 Egress</dt><dd className="small">{sel.verdict.egress.isolated ? `격리됨 · 허용한 정책: ${sel.verdict.egress.allowedBy.join(', ') || '없음'}` : '격리 안 됨 (모두 허용)'}</dd><dt>받는 쪽 Ingress</dt><dd className="small">{sel.verdict.ingress.isolated ? `격리됨 · 허용한 정책: ${sel.verdict.ingress.allowedBy.join(', ') || '없음'}` : '격리 안 됨 (모두 허용)'}</dd></div>
        </div></section>}
        <section className="card"><div className="card-h"><h3>정책 라이브러리</h3><span className="small muted">눌러서 적용 / 삭제</span></div><div className="card-b lib-list">
          {POLICY_LIBRARY.map((l) => { const name = l.policy.metadata.name; const on = applied.has(name);
            return <div key={l.id} className={`lib-i ${on ? 'on' : ''}`} data-coach={`lib:${l.id}`}>
              <div className="row"><b className="small">{l.title}</b><span className="grow" />{on ? <button className="btn sm" onClick={() => onAct({ type: 'delete', namespace: 'shop', name })}><Trash2 />삭제</button> : <button className="btn sm primary" onClick={() => onAct({ type: 'apply', policy: structuredClone(l.policy) })}><Plus />적용</button>}</div>
              <div className="small muted">{l.why}</div>
              <details><summary className="small">YAML</summary><pre className="term small">{stringify(l.policy)}</pre></details>
            </div>; })}
        </div></section>
        <section className="card"><div className="card-h"><h3>직접 작성</h3></div><div className="card-b">
          <textarea className="input mono" rows={6} value={yamlText} onChange={(e) => setYaml(e.target.value)} placeholder={'apiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata: { name: my-policy, namespace: shop }\nspec: …'} aria-label="NetworkPolicy YAML" />
          <div className="row"><button className="btn sm" onClick={applyYaml} disabled={!yamlText.trim()}>적용</button>{err && <span className="small err-text">{err}</span>}</div>
        </div></section>
        <LabLog lines={st.log} />
      </div>
    </div>
  );
}

// ── RBAC
export function RbacLabView({ st, onAct, selected, onSelect }: LabProps<RbacLab, RbacAction>) {
  const probe = PROBES.find((p) => p.id === selected);
  const dec = probe && authorize(st, probe.req);
  const g = rbacGraph(st, null);
  const hotB = new Set(dec?.grants.map((x) => x.binding)); const hotR = new Set(dec?.grants.map((x) => x.role));
  const exists = (o: any) => ({ Role: st.roles, ClusterRole: st.clusterroles, RoleBinding: st.rolebindings, ClusterRoleBinding: st.clusterrolebindings } as any)[o.kind].some((x: any) => x.metadata.name === o.metadata.name && x.metadata.namespace === o.metadata.namespace);
  const desc = (p: typeof PROBES[number]) => `${p.req.verb} ${p.req.resource}${p.req.subresource ? '/' + p.req.subresource : ''}${p.req.namespace ? ` (ns ${p.req.namespace})` : ' (클러스터)'}`;
  return (
    <div className="lab">
      <div className="stack" style={{ minWidth: 0 }}>
        <section className="card"><div className="card-h"><h3>요청 — 허용될까?</h3><Src s="derived" /></div><div className="card-b">
          <table className="t compact" data-coach="probe"><thead><tr><th>누가</th><th>무엇을</th><th>결과</th><th>목표</th></tr></thead><tbody>
            {PROBES.map((p) => { const ok = authorize(st, p.req).allowed; return <tr key={p.id} className={`clickable ${selected === p.id ? 'sel' : ''}`} onClick={() => onSelect(p.id)}><td className="small">{p.who}</td><td className="mono small">{desc(p)}</td><td><Verdict ok={ok}>{ok ? 'yes' : 'no'}</Verdict></td><td className="small nowrap">{p.want === 'allow' ? 'yes' : 'no'}{(p.want === 'allow') === ok ? ' ✓' : ''}</td></tr>; })}
          </tbody></table>
        </div></section>
        {probe && dec && <section className="card sel-card" aria-label="선택한 요청"><div className="card-h"><h3>{probe.who} · <span className="mono">{desc(probe)}</span></h3><Verdict ok={dec.allowed}>{dec.allowed ? 'yes' : 'no'}</Verdict></div><div className="card-b">
          <Cmd cmd={canI(probe.req)} />
          {dec.allowed ? <ul className="small">{dec.grants.map((x, i) => <li key={i}>{x.bindingKind} <b className="mono">{x.binding}</b> → {x.roleKind} <b className="mono">{x.role}</b> · 범위 {x.scope} · 규칙 <code>{(x.rule.verbs ?? []).join(',')} {(x.rule.resources ?? []).join(',')}</code></li>)}</ul> : <p className="small">{dec.reason}</p>}
          {probe.req.user.startsWith('system:serviceaccount:') && <div className="small muted">ServiceAccount의 사용자 이름은 <code>{probe.req.user}</code>이고, 그룹 <code>system:serviceaccounts</code>, <code>system:serviceaccounts:{probe.req.user.split(':')[2]}</code>에도 속합니다.</div>}
        </div></section>}
        <section className="card"><div className="card-h"><h3>관계도 — 주체 → 바인딩 → 역할</h3><span className="small muted">선택한 요청을 허용한 경로가 강조됩니다</span></div><div className="card-b">
          <div className="rbac-cols">
            <div><div className="small muted">주체 (누구)</div>{g.subjects.map((s) => <div key={s.id} className="rb-node subj"><span className="badge outline">{s.kind === 'ServiceAccount' ? 'SA' : s.kind}</span> <span className="mono small">{s.namespace ? `${s.namespace}/` : ''}{s.name}</span></div>)}{!g.subjects.length && <div className="small muted">바인딩 없음</div>}</div>
            <div><div className="small muted">바인딩 (연결)</div>{g.bindings.map((b) => <div key={b.id} className={`rb-node bind ${hotB.has(b.name) ? 'hot' : ''}`}><span className="badge outline">{b.kind === 'RoleBinding' ? `RB · ${b.namespace}` : 'CRB · 전체'}</span> <span className="mono small">{b.name}</span><div className="small muted">{b.subjects.map((x) => x.split('/').at(-1)).join(', ')} → {b.role.split('/').at(-1)}</div></div>)}</div>
            <div><div className="small muted">역할 (무엇을)</div>{g.roles.map((r) => <div key={r.id} className={`rb-node role ${hotR.has(r.name) ? 'hot' : ''} ${r.missing ? 'missing' : ''}`}><span className="badge outline">{r.kind}{r.namespace ? ` · ${r.namespace}` : ''}</span> <span className="mono small">{r.name}</span>{r.missing ? <div className="small err-text">역할이 없음 — 바인딩이 아무것도 주지 않음</div> : <div className="small muted mono">{r.rules.slice(0, 2).map((x: any) => `${(x.verbs ?? []).join(',')} ${(x.resources ?? x.nonResourceURLs ?? []).join(',')}`).join(' · ')}</div>}</div>)}</div>
          </div>
        </div></section>
        <RbacAsk st={st} />
      </div>
      <div className="stack" style={{ minWidth: 0 }}>
        <section className="card"><div className="card-h"><h3>RBAC 객체 라이브러리</h3></div><div className="card-b lib-list">
          {RBAC_LIBRARY.map((l) => { const on = exists(l.obj); return <div key={l.id} className={`lib-i ${on ? 'on' : ''} ${l.id.includes('admin') ? 'danger' : ''}`} data-coach={`lib:${l.id}`}>
            <div className="row"><b className="small">{l.title}</b><span className="grow" />{on ? <button className="btn sm" onClick={() => onAct({ type: 'delete', kind: l.obj.kind, namespace: l.obj.metadata.namespace, name: l.obj.metadata.name })}><Trash2 />삭제</button> : <button className={`btn sm ${l.id.includes('admin') ? 'danger' : 'primary'}`} onClick={() => onAct({ type: 'apply', obj: structuredClone(l.obj) })}><Plus />적용</button>}</div>
            <div className="small muted">{l.why}</div>
            <details><summary className="small">YAML</summary><pre className="term small">{stringify(l.obj)}</pre></details>
          </div>; })}
        </div></section>
        <RbacYaml onAct={onAct} />
        <LabLog lines={st.log} />
      </div>
    </div>
  );
}

// ── Storage
const SLIB: { id: string; label: string; a: StorageAction }[] = [
  { id: 'pv-manual', label: '정적 PV 5Gi (Retain, 클래스 "")', a: { type: 'createPV', name: 'pv-manual-5gi', capacity: 5, accessModes: ['ReadWriteOnce'], storageClassName: '', reclaimPolicy: 'Retain' } },
  { id: 'claim-manual', label: 'PVC 3Gi (클래스 "")', a: { type: 'createPVC', name: 'claim-manual', request: 3, storageClassName: '' } },
  { id: 'data-fast', label: 'PVC 2Gi (클래스 생략)', a: { type: 'createPVC', name: 'data-fast', request: 2 } },
  { id: 'data-local', label: 'PVC 1Gi (local-wffc)', a: { type: 'createPVC', name: 'data-local', request: 1, storageClassName: 'local-wffc' } },
  { id: 'pod-app', label: 'Pod app (data-local 사용)', a: { type: 'createPod', name: 'app', pvc: 'data-local' } },
];
const PHASE: Record<string, 'ok' | 'warn' | 'idle' | 'info'> = { Bound: 'ok', Pending: 'warn', Available: 'info', Released: 'idle', Running: 'ok', ContainerCreating: 'info', Terminating: 'idle' };
export function StorageLabView({ st, onAct, playing, onPlay, onTick, onReset }: LabProps<StorageState, StorageAction> & { playing: boolean; onPlay: (p: boolean) => void; onTick: () => void; onReset: () => void }) {
  const [n, setN] = useState(1);
  return (
    <div className="stack">
      <div className="sbx-bar" role="toolbar" aria-label="스토리지 실습 제어">
        <button className="btn primary" data-coach="play" onClick={() => onPlay(!playing)}>{playing ? <><Pause />일시정지</> : <><Play />재생</>}</button>
        <button className="btn" onClick={onTick} disabled={playing}><StepForward />한 단계</button>
        <span className="tick mono">t = {st.t}</span><span className="sep" />
        {SLIB.map((l) => <button key={l.id} className="btn sm" data-coach={`lib:${l.id}`} onClick={() => onAct(structuredClone(l.a))}><Plus />{l.label}</button>)}
        <span className="grow" /><button className="btn" onClick={onReset}><RotateCcw />처음부터</button>
      </div>
      <div className="sto-grid">
        <section className="card"><div className="card-h"><h3>StorageClass</h3><Src s="concept" /></div><div className="card-b">
          {st.scs.map((s) => <div key={s.name} className="sto-item"><b className="mono">{s.name}</b>{s.isDefault && <span className="badge outline">기본</span>}<div className="small muted mono">{s.provisioner}</div><div className="small">{s.bindingMode} · reclaim {s.reclaimPolicy}</div></div>)}
        </div></section>
        <section className="card" data-coach="pvc-delete"><div className="card-h"><h3>PVC ↔ PV</h3><span className="small muted">1:1 바인딩</span></div><div className="card-b">
          {st.pvcs.map((c) => { const v = st.pvs.find((x) => x.name === c.volume); return <div key={c.name} className="pair">
            <div className={`sto-item pvc ${c.deleting ? 'term' : ''}`}><div className="row"><b className="mono">{c.name}</b><Health h={c.deleting ? 'idle' : PHASE[c.phase]}>{c.deleting ? 'Terminating' : c.phase}</Health><span className="grow" />{!c.deleting && <button className="btn sm" onClick={() => onAct({ type: 'deletePVC', name: c.name })} aria-label={`PVC ${c.name} 삭제`}><Trash2 /></button>}</div>
              <div className="small">요청 {c.request}Gi · 클래스 <code>{c.storageClassName || '""'}</code>{c.selectedNode && <> · selected-node <code>{c.selectedNode}</code></>}</div></div>
            <span className={`link ${v ? 'on' : ''}`} aria-hidden>{v ? '⇄' : '…'}</span>
            {v ? <PvCard v={v} /> : <div className="sto-item ghost small muted">바인딩된 PV 없음</div>}
          </div>; })}
          {st.pvs.filter((v) => !st.pvcs.some((c) => c.volume === v.name)).map((v) => <div key={v.name} className="pair"><div className="sto-item ghost small muted">(PVC 없음)</div><span className="link" aria-hidden>·</span><PvCard v={v} /></div>)}
          {!st.pvcs.length && !st.pvs.length && <div className="small muted">위의 버튼으로 PV나 PVC를 만들어 보세요.</div>}
        </div></section>
        <section className="card" data-coach="write"><div className="card-h"><h3>노드와 Pod</h3></div><div className="card-b">
          {st.nodes.map((nd) => <div key={nd.name} className="sto-node"><div className="row"><b className="mono">{nd.name}</b><span className="small muted">{nd.zone}</span></div>
            {st.pods.filter((p) => p.node === nd.name).map((p) => <div key={p.name} className="sto-item"><div className="row"><b className="mono">{p.name}</b><Health h={PHASE[p.status] ?? 'warn'}>{p.status}</Health></div>
              <div className="small">볼륨 PVC <code>{p.pvc}</code> → /data</div>
              {p.status === 'Running' && <div className="row"><button className="btn sm" onClick={() => { onAct({ type: 'write', pod: p.name, text: `주문 #${1000 + n} 저장` }); setN(n + 1); }}><PenLine />데이터 쓰기</button><button className="btn sm danger" onClick={() => onAct({ type: 'deletePod', name: p.name })}><Trash2 />Pod 삭제</button></div>}
            </div>)}
          </div>)}
          {st.pods.filter((p) => !p.node).map((p) => <div key={p.name} className="sto-item"><b className="mono">{p.name}</b> <Health h="warn">Pending</Health><div className="small muted">노드 배정 대기 — 볼륨이 준비되어야 함</div></div>)}
        </div></section>
      </div>
      <StorageCustom st={st} onAct={onAct} />
      <section className="card"><div className="card-h"><h3>컴포넌트 흐름</h3><Src s="concept" /></div><div className="card-b"><div className="flow-log">
        {[...st.log].reverse().slice(0, 60).map((e, i) => <div key={i} className={`fl ${e.type === 'Warning' ? 'warn' : ''}`}><span className="mono small muted">t{e.t}</span><ActorChip a={e.actor} /><span className={`kind ${e.kind}`}>{e.kind === 'event' ? 'Event' : '동작'}</span><b className="small">{e.reason}</b><span className="mono small">{e.object}</span><span className="small">{e.message}</span></div>)}
      </div></div></section>
    </div>
  );
}
function PvCard({ v }: { v: StorageState['pvs'][number] }) {
  return <div className="sto-item pv"><div className="row"><b className="mono small">{v.name}</b><Health h={PHASE[v.phase]}>{v.phase}</Health></div>
    <div className="small">{v.capacity}Gi · {v.accessModes.join(',')} · reclaim {v.reclaimPolicy}{v.dynamic ? ' · 동적' : ' · 정적'}{v.node && <> · 노드 <code>{v.node}</code></>}</div>
    <div className="small muted">데이터 {v.data.length}줄{v.data.length ? `: ${v.data.slice(-2).join(' / ')}` : ''}</div></div>;
}

function LabLog({ lines }: { lines: { t: number; text: string }[] }) {
  return <section className="card"><div className="card-h"><h3>실행한 명령</h3></div><div className="card-b">
    {lines.length ? <pre className="term small">{[...lines].reverse().slice(0, 12).map((l) => `$ ${l.text}`).join('\n')}</pre> : <div className="small muted">아직 없음</div>}
  </div></section>;
}

// ── free-form controls: let the student build their own situation instead of only following the library
function RbacAsk({ st }: { st: RbacLab }) {
  const [f, setF] = useState({ who: 'sa:dev:ci-bot', user: 'bob', groups: '', verb: 'get', group: '', resource: 'pods', sub: '', ns: 'dev', name: '' });
  const id = f.who.startsWith('sa:') ? saIdentity(f.who.split(':')[1], f.who.split(':')[2]) : f.who === 'alice' ? { user: 'alice', groups: ['dev-team', 'system:authenticated'] } : { user: f.user.trim() || 'bob', groups: [...f.groups.split(',').map((x) => x.trim()).filter(Boolean), 'system:authenticated'] };
  const req = { ...id, verb: f.verb, group: f.group.trim(), resource: f.resource.trim(), subresource: f.sub.trim() || undefined, namespace: f.ns.trim() || undefined, name: f.name.trim() || undefined };
  const d = req.resource ? authorize(st, req) : null;
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <section className="card"><div className="card-h"><h3>직접 물어보기 (kubectl auth can-i)</h3><Src s="derived" /></div><div className="card-b stack" style={{ gap: 6 }}>
      <div className="ask-grid">
        <label className="f small">누가<select className="input sm" value={f.who} onChange={set('who')}><option value="sa:dev:ci-bot">SA dev/ci-bot</option><option value="sa:dev:default">SA dev/default</option><option value="alice">alice (dev-team)</option><option value="custom">다른 사용자…</option></select></label>
        {f.who === 'custom' && <><label className="f small">사용자<input className="input sm mono" value={f.user} onChange={set('user')} /></label><label className="f small">그룹(쉼표)<input className="input sm mono" value={f.groups} onChange={set('groups')} /></label></>}
        <label className="f small">동사<select className="input sm" value={f.verb} onChange={set('verb')}>{['get', 'list', 'watch', 'create', 'update', 'patch', 'delete'].map((v) => <option key={v}>{v}</option>)}</select></label>
        <label className="f small">API 그룹<input className="input sm mono" value={f.group} onChange={set('group')} placeholder="core는 비움, apps…" /></label>
        <label className="f small">리소스<input className="input sm mono" value={f.resource} onChange={set('resource')} /></label>
        <label className="f small">서브리소스<input className="input sm mono" value={f.sub} onChange={set('sub')} placeholder="log, exec, scale…" /></label>
        <label className="f small">네임스페이스<input className="input sm mono" value={f.ns} onChange={set('ns')} placeholder="비우면 클러스터 범위" /></label>
        <label className="f small">이름<input className="input sm mono" value={f.name} onChange={set('name')} placeholder="resourceNames 확인용" /></label>
      </div>
      {d && <div className={`alert ${d.allowed ? 'ok' : 'warn'}`}><div className="small"><b>{d.allowed ? 'yes' : 'no'}</b> — {d.allowed ? d.grants.map((g) => `${g.bindingKind} ${g.binding} → ${g.roleKind} ${g.role} (${g.scope})`).join(' · ') : d.reason}</div></div>}
      {req.resource && <Cmd cmd={canI(req)} />}
    </div></section>
  );
}
function RbacYaml({ onAct }: { onAct: (a: RbacAction) => void }) {
  const [t, setT] = useState(''); const [err, setErr] = useState('');
  const apply = () => { try { const docs = parseAllDocuments(t).map((d) => d.toJSON()).filter(Boolean); if (!docs.length) throw new Error('문서가 없습니다'); for (const o of docs) onAct({ type: 'apply', obj: o }); setErr(''); } catch (e: any) { setErr(e.message); } };
  return <section className="card"><div className="card-h"><h3>직접 작성 (YAML, 여러 문서는 ---)</h3></div><div className="card-b">
    <textarea className="input mono" rows={6} value={t} onChange={(e) => setT(e.target.value)} placeholder={'apiVersion: rbac.authorization.k8s.io/v1\nkind: Role\nmetadata: { name: secret-reader, namespace: dev }\nrules:\n- { apiGroups: [""], resources: [secrets], verbs: [get] }'} aria-label="RBAC YAML" />
    <div className="row"><button className="btn sm" onClick={apply} disabled={!t.trim()}>적용</button>{err && <span className="small err-text">{err}</span>}</div>
  </div></section>;
}
function StorageCustom({ st, onAct }: { st: StorageState; onAct: (a: StorageAction) => void }) {
  const [c, setC] = useState({ name: 'my-claim', size: '1', cls: '(생략)', mode: 'ReadWriteOnce' });
  const [p, setP] = useState({ name: 'my-pod', pvc: '', node: '' });
  const pvcs = st.pvcs.map((x) => x.name);
  return (
    <section className="card"><div className="card-h"><h3>직접 만들기</h3><span className="small muted">이름·크기·클래스·접근 모드를 바꿔 결과를 비교해 보세요</span></div><div className="card-b stack" style={{ gap: 8 }}>
      <div className="row wrap">
        <b className="small">PVC</b>
        <input className="input sm mono" style={{ width: 120 }} value={c.name} onChange={(e) => setC({ ...c, name: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} aria-label="PVC 이름" />
        <input className="input sm mono" style={{ width: 60 }} value={c.size} onChange={(e) => setC({ ...c, size: e.target.value.replace(/\D/g, '') })} aria-label="요청 크기 Gi" /><span className="small">Gi</span>
        <select className="input sm" value={c.cls} onChange={(e) => setC({ ...c, cls: e.target.value })} aria-label="storageClassName"><option>(생략)</option><option value="">"" (정적 PV만)</option>{st.scs.map((s) => <option key={s.name}>{s.name}</option>)}<option value="no-such-class">no-such-class (없는 클래스)</option></select>
        <select className="input sm" value={c.mode} onChange={(e) => setC({ ...c, mode: e.target.value })} aria-label="accessModes">{['ReadWriteOnce', 'ReadWriteOncePod', 'ReadOnlyMany', 'ReadWriteMany'].map((m) => <option key={m}>{m}</option>)}</select>
        <button className="btn sm primary" disabled={!c.name || !+c.size || pvcs.includes(c.name)} onClick={() => onAct({ type: 'createPVC', name: c.name, request: +c.size, accessModes: [c.mode], ...(c.cls === '(생략)' ? {} : { storageClassName: c.cls }) })}><Plus />PVC 만들기</button>
      </div>
      <div className="row wrap">
        <b className="small">Pod</b>
        <input className="input sm mono" style={{ width: 120 }} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} aria-label="Pod 이름" />
        <select className="input sm" value={p.pvc} onChange={(e) => setP({ ...p, pvc: e.target.value })} aria-label="사용할 PVC"><option value="">PVC 선택…</option>{pvcs.map((n) => <option key={n}>{n}</option>)}</select>
        <select className="input sm" value={p.node} onChange={(e) => setP({ ...p, node: e.target.value })} aria-label="노드 지정"><option value="">노드: 스케줄러에 맡김</option>{st.nodes.map((n) => <option key={n.name} value={n.name}>{n.name} ({n.zone})</option>)}</select>
        <button className="btn sm primary" disabled={!p.name || !p.pvc || st.pods.some((x) => x.name === p.name && x.status !== 'Terminating')} onClick={() => onAct({ type: 'createPod', name: p.name, pvc: p.pvc, ...(p.node ? { node: p.node } : {}) })}><Plus />Pod 만들기</button>
      </div>
      <div className="small muted">해 볼 만한 것: 같은 RWO PVC를 쓰는 Pod 두 개를 서로 다른 노드에 / 같은 노드에 / RWOP로 · 없는 클래스 · "" 클래스로 정적 PV보다 큰 요청</div>
    </div></section>
  );
}
