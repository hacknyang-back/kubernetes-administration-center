// Visual for the Cube Sandbox simulator (packages/core/sim.ts). Pure view + controls; the page owns state.
import { useMemo, useState } from 'react';
import { Server, Database, CalendarClock, RefreshCcw, Cpu, Waypoints, Trash2, Play, Pause, StepForward, RotateCcw, Plus, Minus, Undo2, PlusSquare, Power, PowerOff, Ban, CheckCircle2, LogOut, User, HardDrive, Tag, Gauge, Shield } from 'lucide-react';
import { type SimState, type SimAction, type SimPod, type Actor, type Taint, IMAGES, TIMING, rolloutBounds, nodeUsage, isLive, NS, pdbStatus, CPU_PER_RPS, tplKey } from '../../../../packages/core/sim.ts';
import { Src, Health } from './ui.tsx';

export const ACTOR: Record<Actor, { label: string; icon: any }> = {
  user: { label: '사용자(kubectl)', icon: User }, 'api-server': { label: 'API Server', icon: Server }, etcd: { label: 'etcd', icon: Database },
  scheduler: { label: 'Scheduler', icon: CalendarClock }, 'controller-manager': { label: 'Controller Manager', icon: RefreshCcw }, kubelet: { label: 'kubelet', icon: Cpu }, 'kube-proxy': { label: 'kube-proxy', icon: Waypoints }, csi: { label: 'CSI 드라이버', icon: HardDrive },
};
export function ActorChip({ a }: { a: Actor }) { const { label, icon: I } = ACTOR[a]; return <span className={`actor a-${a}`}><I aria-hidden />{label}</span>; }

export function podHealth(p: SimPod): 'ok' | 'warn' | 'err' | 'info' | 'idle' {
  if (p.status === 'Terminating') return 'idle';
  if (/BackOff|ErrImage/.test(p.status)) return 'err';
  if (p.status === 'Pending') return 'warn';
  return p.ready ? 'ok' : 'info';
}
const kubectlStatus = (p: SimPod) => p.status;
const short = (name: string) => name.split('-').slice(-1)[0];

export type SandboxProps = {
  st: SimState; playing: boolean; speed: number; selected: string | null;
  onAct: (a: SimAction) => void; onTick: () => void; onPlay: (p: boolean) => void; onSpeed: (n: number) => void; onSelect: (pod: string | null) => void; onReset: () => void;
};

export function Sandbox(p: SandboxProps) {
  const { st } = p;
  const [who, setWho] = useState<Actor | null>(null); // filter the flow log to one component
  const now = st.log.filter((e) => e.t === st.t);
  const active = new Set(now.map((e) => e.actor));
  const d = st.deployments[0]; const svc = st.services[0];
  const sel = st.pods.find((x) => x.name === p.selected) ?? null;
  const workers = st.nodes.filter((n) => n.role === 'worker');
  const cp = st.nodes.find((n) => n.role === 'control-plane')!;
  return (
    <div className="sbx">
      <div className="sbx-bar" role="toolbar" aria-label="시뮬레이터 제어">
        <button className="btn primary" data-coach="play" onClick={() => p.onPlay(!p.playing)} aria-label={p.playing ? '일시정지' : '재생'}>{p.playing ? <><Pause />일시정지</> : <><Play />재생</>}</button>
        <button className="btn" onClick={p.onTick} disabled={p.playing}><StepForward />한 단계</button>
        <select className="input" value={p.speed} onChange={(e) => p.onSpeed(+e.target.value)} aria-label="속도"><option value={1600}>느리게</option><option value={900}>보통</option><option value={400}>빠르게</option></select>
        <span className="tick mono" title="시뮬레이션 시각 (1틱 ≈ 수 초, 압축됨)">t = {st.t}</span>
        <span className="sep" />
        <span className="row" data-coach="replicas" style={{ gap: 4 }}><span className="small muted">replicas</span>
        <button className="btn sm" onClick={() => p.onAct({ type: 'scale', deployment: d.name, replicas: d.replicas - 1 })} aria-label="replicas 줄이기"><Minus /></button>
        <b className="mono" aria-live="polite">{d.replicas}</b>
        <button className="btn sm" onClick={() => p.onAct({ type: 'scale', deployment: d.name, replicas: d.replicas + 1 })} aria-label="replicas 늘리기"><Plus /></button></span>
        <select className="input mono" data-coach="image" value={[...IMAGES.good, IMAGES.bad, IMAGES.crash].includes(d.image) ? d.image : ''} onChange={(e) => p.onAct({ type: 'setImage', deployment: d.name, image: e.target.value })} aria-label="이미지">
          {[...IMAGES.good, IMAGES.bad, IMAGES.crash].map((i) => <option key={i} value={i}>{i}{i === IMAGES.bad ? ' (없는 태그)' : i === IMAGES.crash ? ' (바로 종료)' : ''}</option>)}
        </select>
        <button className="btn" data-coach="rollback" onClick={() => p.onAct({ type: 'rollback', deployment: d.name })}><Undo2 />롤백</button>
        <button className="btn" data-coach="add-node" onClick={() => p.onAct({ type: 'addNode' })}><PlusSquare />노드 추가</button>
        <select className="input mono" data-coach="selector" value={svc.selector.app ?? ''} onChange={(e) => p.onAct({ type: 'setSelector', service: svc.name, selector: { app: e.target.value } })} aria-label="Service selector">
          <option value="web">selector app=web</option><option value="wbe">selector app=wbe (오타)</option>
        </select>
        <span className="grow" />
        <button className="btn" onClick={p.onReset}><RotateCcw />처음부터</button>
      </div>
      <AdvancedBar st={st} onAct={p.onAct} />

      <div className="sbx-main">
        <div className="stack" style={{ minWidth: 0 }}>
          <section className="cp" aria-label="Control Plane">
            <div className="cp-h"><b>Control Plane</b> <span className="mono small">{cp.name}</span> <span className="small muted">— taint <code>node-role.kubernetes.io/control-plane:NoSchedule</code>로 일반 Pod 제외</span></div>
            <div className="cp-row">
              {(['api-server', 'etcd', 'scheduler', 'controller-manager'] as Actor[]).map((a) => {
                const { label, icon: I } = ACTOR[a];
                return <button key={a} className={`comp a-${a} ${active.has(a) ? 'on' : ''} ${who === a ? 'pick' : ''}`} onClick={() => setWho(who === a ? null : a)} aria-pressed={who === a} title="눌러서 이 컴포넌트가 한 일만 보기"><I aria-hidden /><div><b>{label}</b><small>{{ 'api-server': '모든 요청의 관문 · watch 제공', etcd: '클러스터 상태 저장소', scheduler: 'Pod → 노드 배정', 'controller-manager': '원하는 상태로 맞추는 루프들' }[a as 'etcd']}</small></div></button>;
              })}
            </div>
          </section>

          <div className="now" aria-live="polite" aria-label="방금 일어난 일">
            {now.length ? now.slice(-6).map((e, i) => <div key={i} className={`now-i ${e.type === 'Warning' ? 'warn' : ''}`}><ActorChip a={e.actor} /><span className="mono small">{e.reason}</span><span>{e.message}</span></div>)
              : <div className="small muted">이번 틱에는 변화가 없습니다 — 클러스터가 원하는 상태에 있거나, 기다리는 중입니다.</div>}
          </div>

          <div className="workers">
            {workers.map((n) => {
              const u = nodeUsage(st, n.name); const pods = st.pods.filter((x) => x.node === n.name);
              const kAct = now.some((e) => e.actor === 'kubelet' && e.node === n.name); const pAct = now.some((e) => e.actor === 'kube-proxy');
              return (
                <section key={n.name} className={`wnode ${n.ready ? '' : 'down'} ${n.unschedulable ? 'cordoned' : ''}`} aria-label={`노드 ${n.name}`}>
                  <div className="wnode-h">
                    <b className="mono">{n.name}</b>
                    {n.ready ? <Health h="ok">Ready</Health> : <Health h="err">NotReady</Health>}
                    {n.unschedulable && <span className="badge h-warn"><Ban aria-hidden />SchedulingDisabled</span>}
                  </div>
                  <div className="nlabels" aria-label="노드 라벨과 taint">
                    <span className="lbl" title="노드 라벨 disktype (nodeSelector로 고를 수 있음)"><Tag aria-hidden />{n.labels.disktype}</span><span className="lbl" title="topology.kubernetes.io/zone">{n.labels['topology.kubernetes.io/zone']}</span>
                    {n.taints.map((t) => <span key={t.key + t.effect} className={`taint ${t.effect}`} title="taint — 견디는(toleration) Pod만 들어올 수 있음">{t.key}{t.value ? `=${t.value}` : ''}:{t.effect}</span>)}
                  </div>
                  <div className="agents"><button className={`agent ${kAct ? 'on' : ''} ${who === 'kubelet' ? 'pick' : ''}`} onClick={() => setWho(who === 'kubelet' ? null : 'kubelet')} aria-pressed={who === 'kubelet'}><Cpu aria-hidden />kubelet</button><button className={`agent ${pAct && n.ready ? 'on' : ''} ${who === 'kube-proxy' ? 'pick' : ''}`} onClick={() => setWho(who === 'kube-proxy' ? null : 'kube-proxy')} aria-pressed={who === 'kube-proxy'}><Waypoints aria-hidden />kube-proxy</button><span className="agent"><span className="mono">10.244.{n.index}.0/24</span></span></div>
                  <div className="meter" title={`CPU requests ${u.cpu}m / ${n.cpu}m`}><div style={{ width: `${Math.min(100, (u.cpu / n.cpu) * 100)}%` }} /><span>CPU requests {u.cpu}/{n.cpu}m</span></div>
                  <div className="pods" role="list" data-coach="pod">
                    {pods.map((x) => <PodChip key={x.name} pod={x} selected={x.name === p.selected} onClick={() => p.onSelect(x.name === p.selected ? null : x.name)} />)}
                    {!pods.length && <span className="small muted">Pod 없음</span>}
                  </div>
                  <div className="wnode-f" data-coach="node-menu">
                    <select className="input sm" data-coach="taint" value="" onChange={(e) => { const t = TAINTS[+e.target.value]; if (e.target.value !== '' && t) p.onAct({ type: 'taint', node: n.name, taint: t, on: !n.taints.some((x) => x.key === t.key && x.effect === t.effect) }); }} aria-label={`${n.name} taint`}>
                      <option value="">taint…</option>{TAINTS.map((t, i) => <option key={i} value={i}>{n.taints.some((x) => x.key === t.key) ? '− 제거 ' : '+ '}{t.key}{t.value ? `=${t.value}` : ''}:{t.effect}</option>)}
                    </select>
                    <button className="btn sm" onClick={() => p.onAct({ type: 'cordon', node: n.name, on: !n.unschedulable })}>{n.unschedulable ? <><CheckCircle2 />uncordon</> : <><Ban />cordon</>}</button>
                    <button className="btn sm" onClick={() => p.onAct({ type: 'drain', node: n.name })} disabled={!n.ready}><LogOut />drain</button>
                    {n.ready ? <button className="btn sm danger" onClick={() => p.onAct({ type: 'nodeDown', node: n.name })}><PowerOff />장애 발생</button>
                      : <button className="btn sm" onClick={() => p.onAct({ type: 'nodeUp', node: n.name })}><Power />복구</button>}
                  </div>
                </section>
              );
            })}
          </div>
          <div data-coach="pending"><Unscheduled st={st} selected={p.selected} onSelect={p.onSelect} /></div>
        </div>

        <div className="stack" style={{ minWidth: 0 }}>
          {sel && <PodPanel st={st} pod={sel} onAct={p.onAct} onClose={() => p.onSelect(null)} />}
          {(st.hpa || st.history.some((h) => h.load !== st.history[0].load)) && <HpaPanel st={st} />}
          {st.pdb && <PdbPanel st={st} />}
          <DeploymentPanel st={st} />
          <section className="card"><div className="card-h"><h3>Service&nbsp;<span className="mono">{svc.name}</span></h3><span className="mono small">{svc.clusterIP}:{svc.port}</span></div><div className="card-b">
            <div className="small">selector <code>{Object.entries(svc.selector).map(([k, v]) => `${k}=${v}`).join(',')}</code> → EndpointSlice <b>{svc.endpoints.filter((e) => e.ready).length}</b>/{svc.endpoints.length} ready</div>
            <ul className="eps">{svc.endpoints.map((e) => <li key={e.pod} className={e.ready ? '' : 'nr'}><span className={`dot ${e.ready ? 'ok' : 'idle'}`} /> <span className="mono">{e.ip}</span> <span className="small muted">{short(e.pod)} · {e.node}</span>{!e.ready && <span className="badge h-idle">not ready</span>}</li>)}</ul>
            {!svc.endpoints.length && <div className="alert warn"><div className="small">엔드포인트가 없습니다 — ClusterIP로 온 요청이 갈 곳이 없습니다.</div></div>}
          </div></section>
        </div>
      </div>
      <BottomTabs st={st} selected={p.selected} who={who} onWho={setWho} />
    </div>
  );
}

const TAINTS: Taint[] = [{ key: 'dedicated', value: 'gpu', effect: 'NoSchedule' }, { key: 'maintenance', effect: 'NoExecute' }];
const TOLS: Record<string, any[]> = { none: [], gpu: [{ key: 'dedicated', operator: 'Equal', value: 'gpu', effect: 'NoSchedule' }], maint: [{ key: 'maintenance', operator: 'Exists', effect: 'NoExecute' }] };
const SELS: Record<string, Record<string, string>> = { none: {}, ssd: { disktype: 'ssd' }, hdd: { disktype: 'hdd' }, zoneb: { 'topology.kubernetes.io/zone': 'zone-b' } };
const keyOf = (rec: Record<string, any>, v: any) => Object.keys(rec).find((k) => JSON.stringify(rec[k]) === JSON.stringify(v)) ?? '';

/** Second toolbar: scheduling constraints, PDB, HPA and load (3차). */
function AdvancedBar({ st, onAct }: { st: SimState; onAct: (a: SimAction) => void }) {
  const d = st.deployments[0];
  return (
    <div className="sbx-bar sbx-bar2" role="toolbar" aria-label="스케줄링·가용성·오토스케일 제어">
      <span className="row" data-coach="template" style={{ gap: 6 }}><span className="small muted">Pod 템플릿</span>
        <select className="input sm mono" value={keyOf(TOLS, d.tolerations)} onChange={(e) => onAct({ type: 'setTemplate', deployment: d.name, tolerations: TOLS[e.target.value] })} aria-label="tolerations">
          <option value="none">toleration 없음</option><option value="gpu">toleration dedicated=gpu</option><option value="maint">toleration maintenance (Exists)</option>
        </select>
        <select className="input sm mono" value={keyOf(SELS, d.nodeSelector)} onChange={(e) => onAct({ type: 'setTemplate', deployment: d.name, nodeSelector: SELS[e.target.value] })} aria-label="nodeSelector">
          <option value="none">nodeSelector 없음</option><option value="ssd">disktype=ssd</option><option value="hdd">disktype=hdd</option><option value="zoneb">zone=zone-b</option>
        </select></span>
      <span className="sep" />
      <span className="row" data-coach="pdb" style={{ gap: 6 }}><Shield aria-hidden size={15} /><span className="small muted">PDB</span>
        <select className="input sm" value={st.pdb?.minAvailable ?? 0} onChange={(e) => onAct(+e.target.value ? { type: 'createPDB', minAvailable: +e.target.value } : { type: 'deletePDB' })} aria-label="PodDisruptionBudget minAvailable">
          <option value={0}>없음</option>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>minAvailable {n}</option>)}
        </select></span>
      <span className="sep" />
      <span className="row" data-coach="hpa" style={{ gap: 6 }}><Gauge aria-hidden size={15} /><span className="small muted">HPA</span>
        {st.hpa ? <button className="btn sm" onClick={() => onAct({ type: 'deleteHPA' })}>HPA 삭제 ({st.hpa.min}–{st.hpa.max}, {st.hpa.target}%)</button>
          : <button className="btn sm" onClick={() => onAct({ type: 'createHPA', min: 2, max: 8, target: 50 })}>HPA 만들기 (2–8, CPU 50%)</button>}</span>
      <span className="row" data-coach="load" style={{ gap: 6 }}><span className="small muted">트래픽</span>
        {[100, 600, 1200, 4000].map((n) => <button key={n} className={`btn sm ${st.load === n ? 'on' : ''}`} aria-pressed={st.load === n} onClick={() => onAct({ type: 'setLoad', load: n })}>{n}</button>)}
        <span className="small mono">req/s</span></span>
    </div>
  );
}

function HpaPanel({ st }: { st: SimState }) {
  const h = st.hpa; const d = st.deployments[0]; const pts = st.history.slice(-60);
  const W = 300, H = 90, maxR = Math.max(8, ...pts.map((x) => x.replicas)), maxU = Math.max(150, ...pts.map((x) => x.util ?? 0));
  const x = (i: number) => (i / Math.max(1, pts.length - 1)) * W;
  // start a new subpath after a gap (no metrics yet) so the path never begins with L
  const line = (f: (q: typeof pts[number]) => number | null, max: number) => pts.map((q, i) => { const v = f(q); return v === null ? '' : `${i && f(pts[i - 1]) !== null ? 'L' : 'M'}${x(i).toFixed(1)},${(H - (v / max) * H).toFixed(1)}`; }).join(' ');
  const util = h?.lastUtil ?? pts.at(-1)?.util ?? null;
  return (
    <section className="card" aria-label="HorizontalPodAutoscaler"><div className="card-h"><h3>HPA&nbsp;<span className="mono">web</span></h3><Src s="concept" /></div><div className="card-b">
      {h ? <div className="small">현재 사용률 <b>{util ?? '—'}%</b> / 목표 <b>{h.target}%</b> · replicas <b>{d.replicas}</b> (min {h.min}, max {h.max}){h.limited && <span className="badge h-warn" style={{ marginLeft: 6 }} title="HPA 조건 ScalingLimited=True">ScalingLimited · {h.limitReason}</span>}</div>
        : <div className="small muted">HPA가 없습니다 — 사용률이 올라도 replicas는 그대로입니다.</div>}
      {h && util !== null && h.lastDesired !== null && <div className="formula mono small">desired = ceil({d.replicas} × {util} / {h.target}) → 추천 {h.lastDesired}{h.limited ? ` → max/min으로 ${d.replicas}` : ''}</div>}
      <svg className="hpa-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`최근 ${pts.length}틱 동안 replicas와 CPU 사용률 그래프`}>
        {h && <line x1={0} x2={W} y1={H - (h.target / maxU) * H} y2={H - (h.target / maxU) * H} className="target" />}
        <path d={line((q) => q.util, maxU)} className="util" />
        <path d={line((q) => q.replicas, maxR)} className="reps" />
      </svg>
      <div className="legend small"><span><i className="sw util" />CPU 사용률 (requests 대비, 최대 {maxU}%)</span><span><i className="sw reps" />replicas (최대 {maxR})</span>{h && <span><i className="sw target" />목표 {h.target}%</span>}</div>
      <div className="small muted">부하 {st.load} req/s × {CPU_PER_RPS}m = {st.load * CPU_PER_RPS}m CPU를 Ready Pod가 나눠 처리 (실습용 가정)</div>
    </div></section>
  );
}

function PdbPanel({ st }: { st: SimState }) {
  const s = pdbStatus(st)!;
  return (
    <section className="card" aria-label="PodDisruptionBudget"><div className="card-h"><h3>PDB&nbsp;<span className="mono">web</span></h3><Src s="concept" /></div><div className="card-b">
      <div className="kv"><dt>minAvailable</dt><dd className="mono">{s.minAvailable}</dd><dt>currentHealthy</dt><dd className="mono">{s.currentHealthy}</dd><dt>disruptionsAllowed</dt><dd><Health h={s.disruptionsAllowed ? 'ok' : 'warn'}>{s.disruptionsAllowed}</Health></dd></div>
      {st.draining.length > 0 && <div className="small" style={{ marginTop: 6 }}>drain 진행 중: <b className="mono">{st.draining.join(', ')}</b>{!s.disruptionsAllowed && ' — 축출이 429로 거부되어 재시도 대기'}</div>}
      <div className="small muted">disruptionsAllowed = currentHealthy − minAvailable. 0이면 Eviction API가 거부합니다. 노드 장애·직접 삭제는 막지 못합니다.</div>
    </div></section>
  );
}

function PodChip({ pod, selected, onClick }: { pod: SimPod; selected: boolean; onClick: () => void }) {
  const h = podHealth(pod);
  return <button role="listitem" className={`spod h-${h} ${pod.status === 'Terminating' ? 'term' : ''} ${pod.node ? '' : 'pending'} ${selected ? 'sel' : ''}`} onClick={onClick}
    title={`${pod.name}\n${pod.status}${pod.ready ? ' · Ready' : ''}\n${pod.image}${pod.ip ? `\nIP ${pod.ip}` : ''}`} aria-label={`Pod ${pod.name} ${pod.status}`}>
    <span className="mono">{short(pod.name)}</span><small>{pod.status === 'Running' ? (pod.ready ? 'Ready' : '준비 중') : pod.status.replace('ContainerCreating', 'Creating')}</small><i>{pod.image.split(':')[1]}</i>
  </button>;
}

function Unscheduled({ st, selected, onSelect }: { st: SimState; selected: string | null; onSelect: (p: string | null) => void }) {
  const list = st.pods.filter((x) => !x.node);
  if (!list.length) return null;
  return <section className="unsched" aria-label="스케줄 대기"><div className="small"><b>스케줄 대기 중 (Pending · nodeName 없음)</b> — 클릭해서 Scheduler의 노드별 판단을 보세요.</div>
    <div className="pods">{list.map((x) => <PodChip key={x.name} pod={x} selected={x.name === selected} onClick={() => onSelect(x.name === selected ? null : x.name)} />)}</div></section>;
}

function PodPanel({ st, pod, onAct, onClose }: { st: SimState; pod: SimPod; onAct: (a: SimAction) => void; onClose: () => void }) {
  const evs = st.log.filter((e) => e.object === `Pod/${pod.name}`).slice(-8);
  return (
    <section className="card sel-card" aria-label="선택한 Pod">
      <div className="card-h"><h3>Pod&nbsp;<span className="mono">{short(pod.name)}</span></h3><div className="row"><Health h={podHealth(pod)}>{pod.status}{pod.ready ? ' · Ready' : ''}</Health><button className="btn sm" onClick={onClose} aria-label="닫기">×</button></div></div>
      <div className="card-b">
        <div className="kv"><dt>이름</dt><dd className="mono small">{pod.name}</dd><dt>노드</dt><dd className="mono">{pod.node ?? '— (아직 배정 안 됨)'}</dd><dt>Pod IP</dt><dd className="mono">{pod.ip ?? '—'}</dd><dt>이미지</dt><dd className="mono">{pod.image}</dd><dt>requests</dt><dd className="mono">cpu {pod.cpu}m · memory {pod.mem}Mi</dd><dt>재시작</dt><dd>{pod.restarts}</dd>{pod.tolerations.length > 0 && <><dt>tolerations</dt><dd className="mono small">{pod.tolerations.map((t) => `${t.key}${t.value ? '=' + t.value : ''}:${t.effect ?? '*'}`).join(', ')}</dd></>}{Object.keys(pod.nodeSelector).length > 0 && <><dt>nodeSelector</dt><dd className="mono small">{Object.entries(pod.nodeSelector).map(([k, v]) => `${k}=${v}`).join(', ')}</dd></>}</div>
        {pod.sched && <>
          <div className="small" style={{ marginTop: 8 }}><b>Scheduler 판단</b> (Filter → Score, t={pod.since})</div>
          <table className="t compact"><tbody>{pod.sched.map((r) => <tr key={r.node}><td className="mono">{r.node}</td><td>{r.ok ? <Health h="ok">통과</Health> : <Health h="err">제외</Health>}</td><td className="small">{r.ok ? `점수 ${r.score}${r.node === pod.node ? ' ← 선택' : ''}` : r.reason}</td></tr>)}</tbody></table>
        </>}
        {pod.lastSchedMsg && !pod.node && <div className="alert warn" style={{ marginTop: 6 }}><div className="mono small">FailedScheduling: {pod.lastSchedMsg}</div></div>}
        <div className="small" style={{ marginTop: 8 }}><b>이 Pod의 기록</b> <span className="muted">(kubectl describe pod의 Events와 같은 reason)</span></div>
        <ul className="mini-log">{evs.map((e, i) => <li key={i}><span className="mono small">t{e.t}</span> <ActorChip a={e.actor} /> <b className="small">{e.reason}</b> <span className="small">{e.message}</span></li>)}</ul>
        {isLive(pod) && <button className="btn danger sm" onClick={() => onAct({ type: 'deletePod', pod: pod.name })}><Trash2 />Pod 삭제</button>}
      </div>
    </section>
  );
}

function DeploymentPanel({ st }: { st: SimState }) {
  const d = st.deployments[0]; const b = rolloutBounds(d);
  const rss = [...st.replicasets].sort((a, z) => z.revision - a.revision);
  const cur = rss.find((r) => tplKey(r.tpl) === tplKey(d))?.name;
  const ready = st.pods.filter((x) => x.deployment === d.name && isLive(x) && x.ready).length;
  return (
    <section className="card"><div className="card-h"><h3>Deployment&nbsp;<span className="mono">{d.name}</span></h3><span className="small">리비전 {d.revision}</span></div><div className="card-b">
      <div className="small">원하는 replicas <b>{d.replicas}</b> · Ready <b>{ready}</b> · 이미지 <code>{d.image}</code></div>
      <div className="small muted">RollingUpdate: maxSurge {d.maxSurge}(={b.surge}) · maxUnavailable {d.maxUnavailable}(={b.unavail}) → Pod 최대 {d.replicas + b.surge}개, Ready 최소 {d.replicas - b.unavail}개</div>
      <div className="rs-list">
        {rss.map((r) => {
          const pods = st.pods.filter((x) => x.rs === r.name);
          return <div key={r.name} className={`rs ${r.name === cur ? 'cur' : ''}`}>
            <div className="rs-h"><span className="mono small">{r.name}</span><span className="small">rev {r.revision}{r.name === cur ? ' · 현재' : ''}</span><span className="mono small">{r.image}{r.tpl.tolerations.length ? ' +tol' : ''}{Object.keys(r.tpl.nodeSelector).length ? ' +sel' : ''}</span><b className="mono">{r.replicas}</b></div>
            <div className="rs-dots">{pods.map((x) => <span key={x.name} className={`dot ${podHealth(x)} ${x.status === 'Terminating' ? 'term' : ''}`} title={`${x.name} ${x.status}`} />)}{!pods.length && <span className="small muted">Pod 0개 (이력으로 보관)</span>}</div>
          </div>;
        })}
      </div>
    </div></section>
  );
}

function BottomTabs({ st, selected, who, onWho }: { st: SimState; selected: string | null; who: Actor | null; onWho: (a: Actor | null) => void }) {
  const [tab, setTab] = useState<'log' | 'pods' | 'rs' | 'events'>('log');
  const [onlyEvents, setOnlyEvents] = useState(false);
  const log = useMemo(() => [...st.log].reverse().filter((e) => (!onlyEvents || e.kind === 'event') && (!who || e.actor === who)).slice(0, 120), [st, onlyEvents, who]);
  const pad = (s: string, n: number) => s.padEnd(n);
  const live = st.pods;
  const podsTxt = [pad('NAME', 30) + pad('READY', 7) + pad('STATUS', 19) + pad('RESTARTS', 10) + pad('AGE', 6) + pad('IP', 14) + 'NODE',
    ...live.map((x) => pad(x.name, 30) + pad(`${x.ready ? 1 : 0}/1`, 7) + pad(kubectlStatus(x), 19) + pad(String(x.restarts), 10) + pad(`${st.t - x.created}t`, 6) + pad(x.ip ?? '<none>', 14) + (x.node ?? '<none>'))].join('\n');
  const d = st.deployments[0];
  const rsTxt = [pad('NAME', 22) + pad('READY', 8) + pad('UP-TO-DATE', 12) + 'AVAILABLE', pad(`deployment.apps/${d.name}`, 22) + pad(`${st.pods.filter((x) => isLive(x) && x.ready).length}/${d.replicas}`, 8) + pad(String(st.pods.filter((x) => isLive(x) && x.image === d.image).length), 12) + st.pods.filter((x) => isLive(x) && x.ready).length, '',
    pad('NAME', 34) + pad('DESIRED', 9) + pad('CURRENT', 9) + 'READY', ...st.replicasets.map((r) => pad(`replicaset.apps/${r.name}`, 34) + pad(String(r.replicas), 9) + pad(String(st.pods.filter((x) => x.rs === r.name && isLive(x)).length), 9) + st.pods.filter((x) => x.rs === r.name && isLive(x) && x.ready).length)].join('\n');
  const evTxt = [pad('LAST', 6) + pad('TYPE', 9) + pad('REASON', 26) + pad('OBJECT', 34) + 'MESSAGE', ...st.log.filter((e) => e.kind === 'event').slice(-40).map((e) => pad(`t${e.t}`, 6) + pad(e.type, 9) + pad(e.reason, 26) + pad(e.object.toLowerCase(), 34) + e.message)].join('\n');
  return (
    <section className="card sbx-tabs"><div className="card-h">
      <div className="tabs" role="tablist">
        {([['log', '컴포넌트 흐름'], ['pods', 'kubectl get pods -o wide'], ['rs', 'kubectl get deploy,rs'], ['events', 'kubectl get events']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'on' : ''} ${k !== 'log' ? 'mono' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'log' && who && <button className="chip on" onClick={() => onWho(null)}>{ACTOR[who].label}만 보는 중 ×</button>}
      {tab === 'log' && <label className="check small"><input type="checkbox" checked={onlyEvents} onChange={(e) => setOnlyEvents(e.target.checked)} />실제 Event로 남는 것만</label>}
    </div><div className="card-b">
      {tab === 'log' && <div className="flow-log">{log.map((e, i) => <div key={i} className={`fl ${e.type === 'Warning' ? 'warn' : ''} ${selected && e.object === `Pod/${selected}` ? 'hl' : ''}`}><span className="mono small muted">t{e.t}</span><ActorChip a={e.actor} /><span className={`kind ${e.kind}`} title={e.kind === 'event' ? '실제 클러스터에서 Event 객체로 기록됨' : '내부 동작 (Event로 기록되지 않음)'}>{e.kind === 'event' ? 'Event' : '동작'}</span><b className="small">{e.reason}</b><span className="mono small">{e.object}</span><span className="small">{e.message}</span></div>)}</div>}
      {tab === 'pods' && <pre className="term">$ kubectl get pods -n {NS} -o wide{'\n'}{podsTxt}</pre>}
      {tab === 'rs' && <pre className="term">$ kubectl get deploy,rs -n {NS}{'\n'}{rsTxt}</pre>}
      {tab === 'events' && <pre className="term">$ kubectl get events -n {NS} --sort-by=.lastTimestamp{'\n'}{evTxt}</pre>}
      <div className="small muted" style={{ marginTop: 6 }}><Src s="concept" /> 시뮬레이션 출력입니다. 시간은 압축되어 있습니다 — 축출 대기 300초 → {TIMING.evictAfter}틱, progressDeadline 600초 → {TIMING.progressDeadline}틱.</div>
    </div></section>
  );
}
