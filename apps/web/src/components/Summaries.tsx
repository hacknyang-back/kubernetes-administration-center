// Kind-specific "상태 요약" + kind-specific actions. Everything shown is read from the object.
import { PodTools } from './PodTools.tsx';
import { useEffect, useRef, useState } from 'react';
import { Eye, Play, Square, RotateCcw, Undo2, Ban, CheckCircle2, LogOut, FileText } from 'lucide-react';
import { api, post } from '../lib/api.ts';
import { useApp, useFetch } from '../lib/state.tsx';
import { Health, Src, Learn, ErrorBox, Kubectl, Modal, ActionButton, fmtTime, age, Loading } from './ui.tsx';
import { podView } from '../../../../packages/core/podstatus.ts';
import { selectorString } from '../../../../packages/core/selector.ts';
import { nodeRoles } from '../../../../packages/core/cluster.ts';
import type { useRunner } from '../lib/run.tsx';

type R = ReturnType<typeof useRunner>;
type P = { o: any; gvr: string; run: R; refresh: () => void };

const Conds = ({ list, title = 'Conditions' }: { list?: any[]; title?: string }) => !list?.length ? null : (
  <div><div className="small muted" style={{ marginBottom: 4 }}>{title} <Src s="observed" /></div>
    <table className="t"><tbody>{list.map((c) => {
      const bad = ['MemoryPressure', 'DiskPressure', 'PIDPressure', 'NetworkUnavailable', 'ReplicaFailure', 'Failed'].includes(c.type) ? c.status === 'True' : c.status !== 'True';
      return <tr key={c.type}><td className="mono" style={{ width: 160 }}>{c.type}</td><td style={{ width: 90 }}><Health h={bad ? (c.status === 'Unknown' ? 'unknown' : 'warn') : 'ok'}>{c.status}</Health></td><td className="small">{c.reason && <b>{c.reason} </b>}{c.message}<div className="muted">{fmtTime(c.lastTransitionTime ?? c.lastUpdateTime)}</div></td></tr>;
    })}</tbody></table></div>
);

export function PodSummary({ o }: P) {
  const v = podView(o);
  return (
    <div className="stack">
      <div className="kv">
        <dt>상태</dt><dd><Health h={v.health}>{v.status}</Health> <span className="small muted">phase: {o.status?.phase} · Ready {v.ready} · 재시작 {v.restarts}</span></dd>
        <dt>노드</dt><dd className="mono">{o.spec?.nodeName ? <a href={`#/o/core/v1/nodes/_/${o.spec.nodeName}`}>{o.spec.nodeName}</a> : '미배치(스케줄 전)'}</dd>
        <dt>Pod IP</dt><dd className="mono">{(o.status?.podIPs ?? []).map((x: any) => x.ip).join(', ') || '—'} {o.spec?.hostNetwork && <span className="badge h-info">hostNetwork — 노드 IP를 공유</span>}</dd>
        <dt>QoS</dt><dd>{o.status?.qosClass ?? '—'}</dd><dt>ServiceAccount</dt><dd className="mono">{o.spec?.serviceAccountName ?? 'default'}</dd>
      </div>
      <div><div className="small muted" style={{ marginBottom: 4 }}>컨테이너 <Src s="observed" /></div>
        <table className="t"><thead><tr><th>이름</th><th>종류</th><th>이미지</th><th>상태</th><th>재시작</th><th>이전 종료</th></tr></thead><tbody>
          {v.containers.map((c) => <tr key={c.type + c.name}><td className="mono">{c.name}</td><td><span className="badge outline">{{ init: 'init', sidecar: 'sidecar', app: '앱', ephemeral: 'ephemeral' }[c.type]}</span></td><td className="mono small">{c.image}</td>
            <td><Health h={c.state === 'Running' ? (c.ready ? 'ok' : 'warn') : c.state === 'Terminated' && c.exitCode === 0 ? 'idle' : c.reason ? 'err' : 'warn'}>{c.state}{c.reason ? `: ${c.reason}` : ''}</Health>{c.message && <div className="small muted">{c.message}</div>}</td>
            <td>{c.restartCount}</td><td className="small">{c.lastState ? `${c.lastState.reason ?? ''} exit ${c.lastState.exitCode}` : '—'}</td></tr>)}
        </tbody></table></div>
      <Conds list={v.conditions} />
      <Learn refs={['k8s-pod-lifecycle', 'k8s-sidecar']}>Pod 상태는 phase만으로 판단하지 않습니다. <b>PodScheduled → Initialized → ContainersReady → Ready</b> 조건과 각 컨테이너의 waiting reason·lastState·exit code를 근거로 표시합니다. <b>restartPolicy: Always</b>인 init 컨테이너는 sidecar로 구분합니다.</Learn>
      <LogViewer o={o} />
      <PodTools o={o} />
    </div>
  );
}

function LogViewer({ o }: { o: any }) {
  const names = [...(o.spec?.initContainers ?? []), ...(o.spec?.containers ?? [])].map((c: any) => c.name);
  const [c, setC] = useState(o.spec?.containers?.[0]?.name);
  const [prev, setPrev] = useState(false); const [follow, setFollow] = useState(false);
  const [text, setText] = useState(''); const [err, setErr] = useState<any>(null); const [on, setOn] = useState(false);
  const ac = useRef<AbortController | null>(null); const box = useRef<HTMLDivElement>(null);
  const start = async () => {
    ac.current?.abort(); const a = new AbortController(); ac.current = a; setText(''); setErr(null); setOn(true);
    try {
      const r = await fetch(`/api/logs?namespace=${o.metadata.namespace}&name=${o.metadata.name}&container=${c}&previous=${prev ? 1 : 0}&follow=${follow ? 1 : 0}&tailLines=500`, { signal: a.signal });
      if (!r.ok) { const j = await r.json().catch(() => ({})); setErr({ code: j.error, message: j.message, k8sStatus: j.k8sStatus }); setOn(false); return; }
      const rd = r.body!.getReader(); const dec = new TextDecoder();
      for (;;) { const { done, value } = await rd.read(); if (done) break; setText((t) => (t + dec.decode(value)).slice(-200_000)); requestAnimationFrame(() => box.current && (box.current.scrollTop = box.current.scrollHeight)); }
    } catch (e: any) { if (e.name !== 'AbortError') setErr({ code: 'network', message: e.message }); }
    setOn(false);
  };
  useEffect(() => () => ac.current?.abort(), []);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row"><b className="row"><FileText size={15} />로그</b>
        <select className="input" value={c} onChange={(e) => setC(e.target.value)} aria-label="컨테이너">{names.map((n) => <option key={n}>{n}</option>)}</select>
        <label className="check"><input type="checkbox" checked={prev} onChange={(e) => setPrev(e.target.checked)} />이전 컨테이너(--previous)</label>
        <label className="check"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />실시간(-f)</label>
        {on ? <button className="btn sm" onClick={() => ac.current?.abort()}><Square />중지</button> : <button className="btn sm" onClick={start}><Play />불러오기</button>}
      </div>
      <ErrorBox error={err} what="로그" />
      {(text || on) && <div className="logbox" ref={box}>{text || '…'}</div>}
      <Kubectl k={{ run: [`kubectl logs ${o.metadata.name} -n ${o.metadata.namespace} -c ${c}${prev ? ' --previous' : ''}${follow ? ' -f' : ''} --tail=500 --timestamps`], verify: [] }} />
    </div>
  );
}

export function NodeSummary({ o, run, refresh }: P) {
  const conds = o.status?.conditions ?? [];
  const lease = useFetch<any>(`/object?gvr=coordination.k8s.io/v1/leases&namespace=kube-node-lease&name=${o.metadata.name}`);
  const [drain, setDrain] = useState(false); const [logs, setLogs] = useState(false);
  const q = (k: string) => o.status?.[k] ?? {};
  return (
    <div className="stack">
      <div className="row">
        {o.spec?.unschedulable
          ? <ActionButton verb="patch" group="" resource="nodes" className="btn" onClick={async () => { await run.exec('/action/cordon', { name: o.metadata.name, on: false }, 'uncordon'); refresh(); }}><CheckCircle2 />uncordon (스케줄 허용)</ActionButton>
          : <ActionButton verb="patch" group="" resource="nodes" className="btn" onClick={async () => { await run.exec('/action/cordon', { name: o.metadata.name, on: true }, 'cordon'); refresh(); }}><Ban />cordon (스케줄 중지)</ActionButton>}
        <ActionButton verb="create" group="" resource="pods/eviction" className="btn danger" dryRunOk onClick={() => setDrain(true)}><LogOut />drain…</ActionButton>
        <button className="btn" onClick={() => setLogs(true)}><FileText />노드 로그 (SSH 없이)</button>
      </div>
      <div className="kv">
        <dt>역할</dt><dd>{nodeRoles(o).join(', ') || <span className="muted">역할 라벨 없음 (정상 — 라벨은 선택 사항)</span>}</dd>
        <dt>주소</dt><dd className="mono">{(o.status?.addresses ?? []).map((a: any) => `${a.type}=${a.address}`).join(' · ')}</dd>
        <dt>Pod CIDR</dt><dd className="mono">{(o.spec?.podCIDRs ?? []).join(', ') || <span className="muted">비어 있음 <Src s="unknown" title="IPAM 방식에 따라 node.spec.podCIDRs가 비어 있을 수 있음" /></span>}</dd>
        <dt>버전</dt><dd className="small">kubelet {q('nodeInfo').kubeletVersion} · {q('nodeInfo').containerRuntimeVersion} · {q('nodeInfo').osImage} · kernel {q('nodeInfo').kernelVersion}</dd>
        <dt>Lease 갱신</dt><dd>{lease.data ? <>{fmtTime(lease.data.object.spec?.renewTime)} ({age(lease.data.object.spec?.renewTime)} 전) <Src s="observed" /></> : lease.error ? <span className="muted">조회 실패</span> : '…'}</dd>
      </div>
      <table className="t"><thead><tr><th>자원</th><th>capacity</th><th>allocatable</th></tr></thead><tbody>{Object.keys(q('capacity')).map((k) => <tr key={k}><td className="mono">{k}</td><td className="mono">{q('capacity')[k]}</td><td className="mono">{q('allocatable')[k]}</td></tr>)}</tbody></table>
      <div><div className="small muted">Taints</div><div className="chips">{(o.spec?.taints ?? []).map((t: any) => <span key={t.key + t.effect} className="chip">{t.key}{t.value ? '=' + t.value : ''}:{t.effect}</span>)}{!(o.spec?.taints ?? []).length && <span className="muted small">없음</span>}</div></div>
      <Conds list={conds} />
      <Learn refs={['k8s-nodes', 'k8s-node-pressure', 'k8s-drain']}>kubelet은 노드 상태를 <b>conditions</b>로 보고하고, <b>kube-node-lease</b>의 Lease를 주기적으로 갱신해 살아 있음을 알립니다. Lease 갱신이 멈추면 노드 컨트롤러가 Ready를 Unknown으로 바꿉니다. allocatable은 capacity에서 시스템 예약분을 뺀, Pod에 쓸 수 있는 양입니다.</Learn>
      {drain && <DrainModal node={o.metadata.name} run={run} onClose={() => { setDrain(false); refresh(); }} />}
      {logs && <NodeLogs node={o.metadata.name} onClose={() => setLogs(false)} />}
    </div>
  );
}

function DrainModal({ node, run, onClose }: { node: string; run: R; onClose: () => void }) {
  const { session } = useApp();
  const [opts, setOpts] = useState({ ignoreDaemonSets: true, deleteEmptyDirData: false, force: false });
  const [plan, setPlan] = useState<any>(null); const [err, setErr] = useState<any>(null); const [done, setDone] = useState<any>(null);
  useEffect(() => { post('/drain/plan', { name: node, opts }).then(setPlan).catch(setErr); }, [JSON.stringify(opts)]);
  const A = { evict: ['h-info', '축출'], skip: ['h-idle', '건너뜀'], blocked: ['h-err', '진행 불가'] } as const;
  return (
    <Modal title={`노드 ${node} drain — 영향 미리보기`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>닫기</button>
      <button className="btn danger solid" disabled={!plan || plan.blocked > 0 || session?.mode !== 'admin'} title={session?.mode !== 'admin' ? '읽기 전용 모드' : ''} onClick={async () => { const r = await run.exec('/drain', { name: node, opts }, `drain ${node}`); if (r.ok) setDone(r.data); }}>cordon 후 drain 실행</button></>}>
      <p className="small">drain은 노드를 <b>cordon</b>한 뒤 <b>Eviction API(policy/v1)</b>로 Pod를 축출합니다. PodDisruptionBudget이 허용하지 않으면 축출이 거부(429)되며, KAC는 이를 그대로 보여 줍니다.</p>
      <div className="row" style={{ margin: '8px 0' }}>
        <label className="check"><input type="checkbox" checked={opts.ignoreDaemonSets} onChange={(e) => setOpts({ ...opts, ignoreDaemonSets: e.target.checked })} />DaemonSet Pod 무시 (--ignore-daemonsets)</label>
        <label className="check"><input type="checkbox" checked={opts.deleteEmptyDirData} onChange={(e) => setOpts({ ...opts, deleteEmptyDirData: e.target.checked })} />emptyDir 데이터 삭제 허용</label>
        <label className="check"><input type="checkbox" checked={opts.force} onChange={(e) => setOpts({ ...opts, force: e.target.checked })} />컨트롤러 없는 Pod 강제 (--force)</label>
      </div>
      <ErrorBox error={err} />
      {!plan && !err && <Loading />}
      {plan && (
        <>
          <div className="small" style={{ marginBottom: 6 }}>축출 {plan.evict} · 진행 불가 {plan.blocked} · 전체 {plan.items.length}</div>
          <table className="t"><thead><tr><th>Pod</th><th>동작</th><th>이유 / PDB</th>{done && <th>결과</th>}</tr></thead><tbody>
            {plan.items.map((i: any) => { const r = done?.results?.find((x: any) => x.name === i.name && x.namespace === i.namespace); return (
              <tr key={i.namespace + i.name}><td className="mono small">{i.namespace}/{i.name}</td><td><span className={`badge ${A[i.action as keyof typeof A][0]}`}>{A[i.action as keyof typeof A][1]}</span></td>
                <td className="small">{i.reason}{i.pdbs.map((p: any) => <div key={p.name} className="muted">PDB {p.name}: 허용 중단 {p.disruptionsAllowed}</div>)}</td>
                {done && <td className="small">{r ? (r.result === 'evicted' ? <Health h="ok">축출됨</Health> : r.result === 'pdb_blocked' ? <Health h="warn">PDB 거부(429)</Health> : <Health h="err">{r.message}</Health>) : '—'}</td>}</tr>); })}
          </tbody></table>
          <div style={{ marginTop: 8 }}><Kubectl k={plan.kubectl} /></div>
        </>
      )}
    </Modal>
  );
}

function NodeLogs({ node, onClose }: { node: string; onClose: () => void }) {
  const [query, setQuery] = useState('kubelet'); const [r, setR] = useState<any>(null); const [busy, setBusy] = useState(false);
  const load = async () => { setBusy(true); setR(await api(`/node-logs?node=${node}&query=${encodeURIComponent(query)}&tailLines=300`).catch((e) => ({ ok: false, message: e.message }))); setBusy(false); };
  return (
    <Modal title={`노드 로그 — ${node}`} onClose={onClose}>
      <p className="small">Node log query(v1.36 Stable)는 API Server의 노드 proxy 경로로 kubelet의 <code>/logs</code>를 읽습니다. SSH가 필요 없습니다.</p>
      <div className="row"><input className="input mono" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="서비스 이름 (query)" /><button className="btn" onClick={load} disabled={busy}>조회</button><span className="small muted">예: kubelet, containerd</span></div>
      {r && (r.ok ? <div className="logbox" style={{ marginTop: 8 }}>{r.text}</div> : <div className="alert warn" style={{ marginTop: 8 }}><div><div className="ttl">조회 불가 ({r.error} {r.status ?? ''})</div><div className="small mono">{r.message}</div><div className="small">{r.hint}</div></div></div>)}
      {r?.kubectl && <div style={{ marginTop: 8 }}><Kubectl k={r.kubectl} /></div>}
      <div style={{ marginTop: 8 }}><Learn refs={['k8s-node-logs', 'k8s-debug-node']}>kubelet 설정 <code>enableSystemLogHandler: true</code>와 <code>enableSystemLogQuery: true</code>가 필요합니다. 더 깊은 진단은 <code>kubectl debug node/…</code>(호스트 네임스페이스를 쓰는 특권 Pod)로 할 수 있지만, KAC는 이를 자동 실행하지 않습니다.</Learn></div>
    </Modal>
  );
}

export function WorkloadSummary({ o, gvr, run, refresh }: P) {
  const kind = o.kind; const ns = o.metadata.namespace; const name = o.metadata.name;
  const [rep, setRep] = useState<number>(o.spec?.replicas ?? 1);
  const scalable = ['Deployment', 'StatefulSet', 'ReplicaSet'].includes(kind);
  const restartable = ['Deployment', 'StatefulSet', 'DaemonSet'].includes(kind);
  const [group, , resource] = gvr.split('/');
  return (
    <div className="stack">
      <div className="kv">
        {o.spec?.replicas !== undefined && <><dt>replicas</dt><dd>원하는 {o.spec.replicas} · Ready {o.status?.readyReplicas ?? 0} · 최신 {o.status?.updatedReplicas ?? 0} · 가용 {o.status?.availableReplicas ?? 0}</dd></>}
        {kind === 'DaemonSet' && <><dt>배치</dt><dd>원하는 {o.status?.desiredNumberScheduled} · Ready {o.status?.numberReady} · 잘못 배치 {o.status?.numberMisscheduled ?? 0}</dd></>}
        {o.spec?.selector && <><dt>selector</dt><dd className="mono">{selectorString(o.spec.selector)}</dd></>}
        {o.spec?.strategy && <><dt>전략</dt><dd>{o.spec.strategy.type}{o.spec.strategy.rollingUpdate ? ` (maxSurge ${o.spec.strategy.rollingUpdate.maxSurge ?? '25%'}, maxUnavailable ${o.spec.strategy.rollingUpdate.maxUnavailable ?? '25%'})` : ''}</dd></>}
        {o.spec?.template && <><dt>이미지</dt><dd className="mono">{o.spec.template.spec.containers.map((c: any) => c.image).join(', ')}</dd></>}
        {kind === 'CronJob' && <><dt>일정</dt><dd className="mono">{o.spec.schedule} {o.spec.timeZone ?? ''}</dd></>}
      </div>
      <div className="row">
        {scalable && <><input className="input" type="number" min={0} value={rep} onChange={(e) => setRep(+e.target.value)} style={{ width: 80 }} aria-label="replicas" />
          <ActionButton verb="patch" group={group === 'core' ? '' : group} resource={`${resource}/scale`} dryRunOk className="btn" onClick={() => run.exec('/action/scale', { gvr, namespace: ns, name, replicas: rep, dryRun: true }, `scale ${name} → ${rep}`)}><Eye />미리보기</ActionButton>
          <ActionButton verb="patch" group={group === 'core' ? '' : group} resource={`${resource}/scale`} className="btn primary" onClick={async () => { await run.exec('/action/scale', { gvr, namespace: ns, name, replicas: rep }, `scale ${name} → ${rep}`); refresh(); }}>스케일</ActionButton></>}
        {restartable && <ActionButton verb="patch" group="apps" resource={resource} className="btn" onClick={async () => { await run.exec('/action/restart', { gvr, namespace: ns, name }, `rollout restart ${name}`); refresh(); }}><RotateCcw />rollout restart</ActionButton>}
      </div>
      <Conds list={o.status?.conditions} />
      {kind === 'Deployment' && <History ns={ns} name={name} run={run} refresh={refresh} />}
      {kind === 'DaemonSet' && <Placement ns={ns} name={name} />}
      {kind === 'Deployment' && <Learn refs={['k8s-deployment', 'k8s-deployment-failed']}>Deployment는 Pod 템플릿이 바뀔 때마다 새 ReplicaSet(리비전)을 만듭니다. <b>rollout restart</b>는 템플릿에 <code>kubectl.kubernetes.io/restartedAt</code> 어노테이션을 넣어 새 ReplicaSet을 만드는 방식입니다. apps/v1에는 rollback API가 없어서 <b>롤백</b>은 이전 ReplicaSet의 템플릿으로 Deployment를 패치하는 방식(kubectl rollout undo와 동일)입니다.</Learn>}
    </div>
  );
}

function History({ ns, name, run, refresh }: { ns: string; name: string; run: R; refresh: () => void }) {
  const { data, error, refresh: re } = useFetch<any>(`/history?namespace=${ns}&name=${name}`);
  return (
    <div><div className="small muted" style={{ marginBottom: 4 }}>롤아웃 이력 (ReplicaSet) <Src s="observed" /> — revisionHistoryLimit {data?.revisionHistoryLimit ?? '…'}: 이보다 오래된 리비전은 정리되어 롤백할 수 없습니다.</div>
      <ErrorBox error={error} />
      {data && <table className="t"><thead><tr><th>리비전</th><th>ReplicaSet</th><th>이미지</th><th>Pod</th><th>생성</th><th /></tr></thead><tbody>
        {data.history.map((h: any) => <tr key={h.name}><td>{h.revision}{h.revision === data.current && <span className="badge brand" style={{ marginLeft: 4 }}>현재</span>}</td><td className="mono small"><a href={`#/o/apps/v1/replicasets/${ns}/${h.name}`}>{h.name}</a></td><td className="mono small">{h.images.join(', ')}</td><td>{h.ready}/{h.replicas}</td><td className="small">{age(h.created)}</td>
          <td>{h.revision !== data.current && <ActionButton verb="patch" group="apps" resource="deployments" className="btn sm" onClick={async () => { await run.exec('/action/rollback', { namespace: ns, name, revision: h.revision }, `rollback ${name} → rev ${h.revision}`); re(); refresh(); }}><Undo2 />이 리비전으로</ActionButton>}</td></tr>)}
      </tbody></table>}
    </div>
  );
}

function Placement({ ns, name }: { ns: string; name: string }) {
  const { data, error } = useFetch<any[]>(`/daemonset-placement?namespace=${ns}&name=${name}`);
  return (
    <div><div className="small muted" style={{ marginBottom: 4 }}>노드별 배치 <Src s="derived" title="taint·nodeSelector·required affinity를 DaemonSet Pod 템플릿과 비교" /></div>
      <ErrorBox error={error} />
      {data && <table className="t"><tbody>{data.map((p) => <tr key={p.node}><td className="mono">{p.node}</td><td>{p.pod ? <Health h="ok">배치됨</Health> : <Health h="idle">배치 안 됨</Health>}</td><td className="small mono">{p.pod ?? p.reasons.join(' · ') ?? ''}</td></tr>)}</tbody></table>}
    </div>
  );
}

export function SecretSummary({ o }: P) {
  const { toast } = useApp();
  const [shown, setShown] = useState<Record<string, string>>({});
  return (
    <div className="stack">
      <div className="alert info"><Eye /><div>base64는 암호화가 아닙니다. KAC는 Secret 값을 기본 마스킹하고, “보기”는 명시적 동작으로만 표시하며 감사 기록에는 <b>값 없이</b> 남깁니다.</div></div>
      <table className="t"><thead><tr><th>키</th><th>값</th><th /></tr></thead><tbody>
        {Object.entries(o.data ?? {}).map(([k, v]) => <tr key={k}><td className="mono">{k}</td><td className="mono small">{shown[k] ?? String(v)}</td>
          <td>{shown[k] === undefined ? <button className="btn sm" onClick={async () => { try { const r = await post('/secret/reveal', { namespace: o.metadata.namespace, name: o.metadata.name, key: k }); setShown((s) => ({ ...s, [k]: r.value })); } catch (e: any) { toast({ kind: 'err', title: '표시 실패', body: e.message }); } }}><Eye />보기</button> : <button className="btn sm" onClick={() => setShown(({ [k]: _, ...s }) => s)}>숨기기</button>}</td></tr>)}
      </tbody></table>
      <Learn refs={['k8s-secret']}>Secret 접근은 RBAC로 제한하고, etcd 암호화(EncryptionConfiguration)를 함께 검토하세요.</Learn>
    </div>
  );
}

export function ConfigMapSummary({ o }: P) {
  return <div className="stack">{Object.entries(o.data ?? {}).map(([k, v]) => <div key={k}><div className="mono small" style={{ fontWeight: 600 }}>{k}</div><pre className="code" style={{ maxHeight: 220 }}>{String(v)}</pre></div>)}{!Object.keys(o.data ?? {}).length && <span className="muted">데이터 없음</span>}</div>;
}

export function NamespaceSummary({ o }: P) {
  const l = o.metadata.labels ?? {};
  return (
    <div className="stack">
      <table className="t"><thead><tr><th>Pod Security 모드</th><th>수준</th><th>버전</th></tr></thead><tbody>
        {['enforce', 'audit', 'warn'].map((m) => <tr key={m}><td>{m}</td><td>{l[`pod-security.kubernetes.io/${m}`] ?? <span className="muted">미설정 (privileged와 동일)</span>}</td><td className="mono small">{l[`pod-security.kubernetes.io/${m}-version`] ?? 'latest'}</td></tr>)}
      </tbody></table>
      <Learn refs={['k8s-psa', 'k8s-pss']}>Pod Security Admission은 네임스페이스 라벨로 <b>privileged / baseline / restricted</b> 수준을 적용합니다. enforce는 거부, audit은 감사 로그, warn은 사용자 경고(API 응답의 Warning 헤더)를 남깁니다. KAC는 적용 시 이 경고를 그대로 보여 줍니다.</Learn>
    </div>
  );
}

export function PvcSummary({ o }: P) {
  const sc = useFetch<any>(o.spec?.storageClassName ? `/object?gvr=storage.k8s.io/v1/storageclasses&name=${o.spec.storageClassName}` : null);
  return (
    <div className="stack">
      <div className="kv">
        <dt>상태</dt><dd><Health h={o.status?.phase === 'Bound' ? 'ok' : 'warn'}>{o.status?.phase}</Health></dd>
        <dt>StorageClass</dt><dd className="mono">{o.spec?.storageClassName ?? '(지정 안 함 → 기본 StorageClass)'} {sc.error && <span className="badge h-err">존재하지 않음</span>}</dd>
        {sc.data && <><dt>바인딩 모드</dt><dd>{sc.data.object.volumeBindingMode ?? 'Immediate'} · 프로비저너 <span className="mono">{sc.data.object.provisioner}</span> · 확장 {sc.data.object.allowVolumeExpansion ? '가능' : '불가'}</dd></>}
        <dt>요청</dt><dd>{o.spec?.resources?.requests?.storage} · {(o.spec?.accessModes ?? []).join(', ')}</dd>
        <dt>PV</dt><dd className="mono">{o.spec?.volumeName ? <a href={`#/o/core/v1/persistentvolumes/_/${o.spec.volumeName}`}>{o.spec.volumeName}</a> : '—'}</dd>
      </div>
      <Learn refs={['k8s-pv', 'k8s-storageclass', 'k8s-volume-expansion']}>StorageClass의 <b>volumeBindingMode: WaitForFirstConsumer</b>이면 이 PVC를 쓰는 Pod가 스케줄될 때까지 Pending이 <b>정상</b>입니다. 용량 확장은 StorageClass의 allowVolumeExpansion이 true일 때 PVC의 요청 크기를 늘려서 합니다.</Learn>
    </div>
  );
}

export function GenericSummary({ o }: P) {
  return <Conds list={o.status?.conditions} />;
}
