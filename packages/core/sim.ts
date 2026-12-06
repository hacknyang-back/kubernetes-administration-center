// Cube Sandbox — a deterministic, in-browser model of the Kubernetes control loop for education.
// It is a CONCEPT model (labelled as such in the UI), not a cluster: one tick ≈ a few seconds,
// timeouts are compressed. Behaviour follows the official component docs:
//  - Deployment rolling update (maxSurge/maxUnavailable, progressDeadlineSeconds)
//    https://kubernetes.io/docs/concepts/workloads/controllers/deployment/
//  - ReplicaSet reconcile, scheduler Filter→Score, kubelet image pull / CrashLoopBackOff,
//    node lifecycle taints + taint-based eviction, EndpointSlice readiness, kube-proxy sync.
//  - Taints/Tolerations + nodeSelector (scheduler TaintToleration / NodeAffinity filters)
//    https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/
//  - kubectl drain via the Eviction API, blocked by PodDisruptionBudget (HTTP 429, retried)
//    https://kubernetes.io/docs/concepts/workloads/pods/disruptions/
//  - HorizontalPodAutoscaler: desired = ceil(current × currentUtil / target), 10% tolerance,
//    scale-down stabilization window, default scale-up policy max(×2, +4)
//    https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/
// Event reasons/messages mirror real Events so students recognise them in `kubectl get events`.

export type Actor = 'user' | 'api-server' | 'etcd' | 'scheduler' | 'controller-manager' | 'kubelet' | 'kube-proxy' | 'csi';
/** kind 'event' = would exist as a real Event object; 'step' = internal behaviour with no Event. */
export type SimEvent = { t: number; actor: Actor; kind: 'event' | 'step'; type: 'Normal' | 'Warning'; reason: string; object: string; message: string; node?: string };
export type Taint = { key: string; value?: string; effect: 'NoSchedule' | 'NoExecute' };
export type Toleration = { key?: string; operator?: 'Equal' | 'Exists'; value?: string; effect?: Taint['effect'] };
export type SimNode = { name: string; role: 'control-plane' | 'worker'; ready: boolean; unschedulable: boolean; taints: Taint[]; labels: Record<string, string>; cpu: number; mem: number; index: number; nextIp: number; notReadyAt: number | null };
export type PodStatus = 'Pending' | 'ContainerCreating' | 'Running' | 'ErrImagePull' | 'ImagePullBackOff' | 'CrashLoopBackOff' | 'Terminating';
export type SchedResult = { node: string; ok: boolean; reason: string; score?: number };
export type SimPod = {
  name: string; deployment: string; rs: string; node: string | null; status: PodStatus; ready: boolean; image: string;
  cpu: number; mem: number; labels: Record<string, string>; since: number; created: number; restarts: number; ip: string | null;
  tolerations: Toleration[]; nodeSelector: Record<string, string>;
  sched: SchedResult[] | null; lastSchedMsg: string | null; deleteAt: number | null;
};
export type Template = { image: string; tolerations: Toleration[]; nodeSelector: Record<string, string> };
export type SimRS = { name: string; deployment: string; revision: number; image: string; tpl: Template; replicas: number };
export type SimDeployment = Template & { name: string; replicas: number; cpu: number; mem: number; labels: Record<string, string>; maxSurge: string; maxUnavailable: string; revision: number; progressAt: number; deadlineReported: boolean };
export type SimHPA = { min: number; max: number; target: number; recs: { t: number; n: number }[]; lastUtil: number | null; lastDesired: number | null; limited: boolean; limitReason?: 'TooManyReplicas' | 'TooFewReplicas' | null };
export type SimPDB = { minAvailable: number };
export type HpaPoint = { t: number; load: number; util: number | null; replicas: number; ready: number };
export type Endpoint = { pod: string; ip: string; node: string; ready: boolean };
export type SimService = { name: string; selector: Record<string, string>; port: number; targetPort: number; clusterIP: string; endpoints: Endpoint[] };
export type SimState = {
  t: number; seq: number; nodes: SimNode[]; deployments: SimDeployment[]; replicasets: SimRS[]; pods: SimPod[]; services: SimService[]; log: SimEvent[];
  /** request load on Service web (req/s) — drives CPU usage for the HPA */
  load: number; hpa: SimHPA | null; history: HpaPoint[]; pdb: SimPDB | null; draining: string[]; blockedAt: Record<string, number>;
};

export type SimAction =
  | { type: 'scale'; deployment: string; replicas: number }
  | { type: 'setImage'; deployment: string; image: string }
  | { type: 'rollback'; deployment: string }
  | { type: 'deletePod'; pod: string }
  | { type: 'cordon'; node: string; on: boolean }
  | { type: 'drain'; node: string }
  | { type: 'nodeDown'; node: string }
  | { type: 'nodeUp'; node: string }
  | { type: 'addNode' }
  | { type: 'setSelector'; service: string; selector: Record<string, string> }
  | { type: 'taint'; node: string; taint: Taint; on: boolean }
  | { type: 'setTemplate'; deployment: string; tolerations?: Toleration[]; nodeSelector?: Record<string, string> }
  | { type: 'createHPA'; min: number; max: number; target: number }
  | { type: 'deleteHPA' }
  | { type: 'setLoad'; load: number }
  | { type: 'createPDB'; minAvailable: number }
  | { type: 'deletePDB' };

export const NS = 'default';
export const IMAGES = { good: ['nginx:1.27', 'nginx:1.28'], bad: 'nginx:1.28-typo', crash: 'busybox:crash' };
const pullFails = (img: string) => /typo|no-such/.test(img);
const crashes = (img: string) => /crash/.test(img);
/** Compressed timings (ticks). Real values noted for the UI. */
export const TIMING = { evictAfter: 6 /* tolerationSeconds 300 */, progressDeadline: 18 /* progressDeadlineSeconds 600 */, crashBackoff: 3, hpaWindow: 10 /* scale-down stabilization 300s */, drainRetry: 2 /* kubectl drain retries 429 after 5s */ };
/** CPU cost of one request per second, in millicores (concept constant for the HPA lesson). */
export const CPU_PER_RPS = 0.5;
/** Teaching notes: what the sandbox compresses or leaves out compared with a real cluster. */
export const SIMPLIFICATIONS: { topic: string; sim: string; real: string }[] = [
  { topic: '시간', sim: '1틱 ≈ 수 초. 모든 컨트롤러가 틱마다 순서대로 한 번 실행', real: '컨트롤러는 watch 이벤트에 반응해 각자 비동기로 동작하며 순서가 보장되지 않음' },
  { topic: '노드 장애 감지', sim: '전원 차단 다음 틱에 NotReady', real: 'kubelet Lease 갱신이 node-monitor-grace-period(수십 초) 동안 없을 때 NotReady/Unknown' },
  { topic: 'Pod 축출', sim: `NotReady 후 ${TIMING.evictAfter}틱`, real: '기본 toleration node.kubernetes.io/unreachable·not-ready NoExecute tolerationSeconds=300 (DefaultTolerationSeconds admission)' },
  { topic: 'Pod 종료', sim: '삭제 다음 틱에 사라짐', real: 'terminationGracePeriodSeconds(기본 30초) 동안 SIGTERM 후 정리, 그 뒤 SIGKILL' },
  { topic: '롤아웃 시간 초과', sim: '18틱', real: 'progressDeadlineSeconds 기본 600초' },
  { topic: '스케줄러 점수', sim: 'LeastAllocated + 같은 앱 분산 가산점만 사용', real: '여러 Score 플러그인(NodeResourcesFit, ImageLocality, InterPodAffinity, PodTopologySpread 등)의 가중합' },
  { topic: 'HPA', sim: 'Ready Pod 평균 CPU로 매 틱 계산, 축소 안정화 창 10틱', real: '기본 15초 주기, 축소 stabilizationWindowSeconds 300초, 준비 중·메트릭 없는 Pod에 대한 보수적 처리 규칙이 더 있음' },
  { topic: 'drain', sim: '축출이 429로 거부되면 2틱 뒤 재시도', real: 'kubectl drain이 5초마다 재시도, --timeout까지' },
  { topic: 'FailedScheduling 문구', sim: '노드별 이유만 표시', real: '1.27+에서는 뒤에 "preemption: 0/N nodes are available: …"(선점 시도 결과)가 이어 붙음' },
  { topic: 'HPA 제한', sim: 'min/max에 걸리면 ScalingLimited 표시', real: '조건 ScalingLimited=True, reason TooManyReplicas / TooFewReplicas. 메트릭이 없으면 ScalingActive=False' },
  { topic: '모델링하지 않음', sim: '—', real: 'DaemonSet, 여러 Deployment, Pod affinity, PreferNoSchedule, 우선순위·선점, Cluster Autoscaler' },
];
const CP_TAINT: Taint = { key: 'node-role.kubernetes.io/control-plane', effect: 'NoSchedule' };
const UNREACHABLE = 'node.kubernetes.io/unreachable';

function hash(s: string) { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0).toString(36).padStart(7, '0'); }
const BASE36 = 'bcdfghjklmnpqrstvwxz2456789';
const suffix = (s: string) => { let h = parseInt(hash(s), 36), o = ''; for (let i = 0; i < 5; i++) { o += BASE36[h % BASE36.length]; h = Math.floor(h / BASE36.length); } return o; };

export function resolvePct(v: string, replicas: number, roundUp: boolean) {
  if (!v.endsWith('%')) return +v;
  const x = (replicas * parseFloat(v)) / 100; return roundUp ? Math.ceil(x) : Math.floor(x);
}
export function rolloutBounds(d: SimDeployment) {
  const surge = resolvePct(d.maxSurge, d.replicas, true); let unavail = resolvePct(d.maxUnavailable, d.replicas, false);
  if (surge === 0 && unavail === 0) unavail = 1; // same guard as the deployment controller
  return { surge, unavail };
}

const ZONE = ['zone-a', 'zone-a', 'zone-b', 'zone-b'], DISK = ['ssd', 'hdd', 'ssd', 'hdd'];
function mkNode(index: number, role: SimNode['role'], name: string): SimNode {
  const labels: Record<string, string> = { 'kubernetes.io/hostname': name, 'topology.kubernetes.io/zone': role === 'control-plane' ? 'zone-a' : ZONE[(index - 1) % 4], ...(role === 'worker' ? { disktype: DISK[(index - 1) % 4] } : { 'node-role.kubernetes.io/control-plane': '' }) };
  return { name, role, index, ready: true, unschedulable: false, labels, taints: role === 'control-plane' ? [CP_TAINT] : [], cpu: role === 'control-plane' ? 2000 : 1000, mem: role === 'control-plane' ? 4096 : 2048, nextIp: 2, notReadyAt: null };
}

export type Preset = { workers?: number; replicas?: number; image?: string; maxSurge?: string; maxUnavailable?: string; cpu?: number; load?: number };
export function createSim(p: Preset = {}): SimState {
  const nodes = [mkNode(0, 'control-plane', 'cp-1'), ...Array.from({ length: p.workers ?? 3 }, (_, i) => mkNode(i + 1, 'worker', `worker-${i + 1}`))];
  const st: SimState = { t: 0, seq: 0, nodes, deployments: [], replicasets: [], pods: [], services: [], log: [], load: p.load ?? 150, hpa: null, history: [], pdb: null, draining: [], blockedAt: {} };
  const labels = { app: 'web' };
  st.deployments.push({ name: 'web', replicas: p.replicas ?? 3, image: p.image ?? 'nginx:1.27', cpu: p.cpu ?? 250, mem: 128, labels, tolerations: [], nodeSelector: {}, maxSurge: p.maxSurge ?? '25%', maxUnavailable: p.maxUnavailable ?? '25%', revision: 0, progressAt: 0, deadlineReported: false });
  st.services.push({ name: 'web', selector: { app: 'web' }, port: 80, targetPort: 80, clusterIP: '10.96.0.20', endpoints: [] });
  log(st, 'user', 'step', 'Normal', 'Apply', 'Deployment/web', 'kubectl apply -f web.yaml (Deployment + Service)');
  apiWrite(st, 'Deployment/web', 'create');
  return st;
}

function log(st: SimState, actor: Actor, kind: SimEvent['kind'], type: SimEvent['type'], reason: string, object: string, message: string, node?: string) {
  st.log.push({ t: st.t, actor, kind, type, reason, object, message, node });
  if (st.log.length > 600) st.log.splice(0, st.log.length - 600);
}
/** Every change goes through the API server and is persisted in etcd — the hub-and-spoke lesson. */
function apiWrite(st: SimState, object: string, verb: string) {
  log(st, 'api-server', 'step', 'Normal', 'Admitted', object, `${verb}: 인증 → 인가(RBAC) → admission → 검증 통과`);
  log(st, 'etcd', 'step', 'Normal', 'Persisted', object, '원하는 상태(spec)를 저장하고 watch 중인 컨트롤러에 변경 알림');
}

const clone = (st: SimState): SimState => structuredClone(st);
const live = (p: SimPod) => p.status !== 'Terminating';
const used = (st: SimState, node: string) => st.pods.filter((p) => p.node === node && live(p)).reduce((a, p) => ({ cpu: a.cpu + p.cpu, mem: a.mem + p.mem }), { cpu: 0, mem: 0 });

export function act(prev: SimState, a: SimAction): SimState {
  const st = clone(prev);
  const dep = (n: string) => st.deployments.find((d) => d.name === n)!;
  const node = (n: string) => st.nodes.find((x) => x.name === n)!;
  switch (a.type) {
    case 'scale': {
      const d = dep(a.deployment); const r = Math.max(0, Math.min(40, a.replicas));
      log(st, 'user', 'step', 'Normal', 'Scale', `Deployment/${d.name}`, `kubectl scale deployment ${d.name} --replicas=${r}`);
      apiWrite(st, `Deployment/${d.name}`, 'patch spec.replicas'); d.replicas = r; break;
    }
    case 'setImage': case 'rollback': {
      const d = dep(a.deployment);
      let img = a.type === 'setImage' ? a.image : null;
      if (a.type === 'rollback') {
        const prevRs = st.replicasets.filter((r) => r.deployment === d.name && tplKey(r.tpl) !== tplKey(d)).sort((x, y) => y.revision - x.revision)[0];
        if (!prevRs) { log(st, 'user', 'step', 'Warning', 'NoHistory', `Deployment/${d.name}`, '되돌릴 이전 리비전이 없습니다'); return st; }
        log(st, 'user', 'step', 'Normal', 'Rollback', `Deployment/${d.name}`, `kubectl rollout undo deployment/${d.name}  (리비전 ${prevRs.revision}의 템플릿으로)`);
        apiWrite(st, `Deployment/${d.name}`, 'patch spec.template'); Object.assign(d, structuredClone(prevRs.tpl)); d.progressAt = st.t; d.deadlineReported = false; break;
      }
      log(st, 'user', 'step', 'Normal', 'SetImage', `Deployment/${d.name}`, `kubectl set image deployment/${d.name} web=${img}`);
      if (img === d.image) return st;
      apiWrite(st, `Deployment/${d.name}`, 'patch spec.template'); d.image = img!; d.progressAt = st.t; d.deadlineReported = false; break;
    }
    case 'deletePod': {
      const p = st.pods.find((x) => x.name === a.pod); if (!p || !live(p)) return st;
      log(st, 'user', 'step', 'Normal', 'Delete', `Pod/${p.name}`, `kubectl delete pod ${p.name}`);
      apiWrite(st, `Pod/${p.name}`, 'delete (deletionTimestamp 설정, grace period 시작)');
      terminate(st, p); break;
    }
    case 'cordon': {
      const n = node(a.node); n.unschedulable = a.on;
      log(st, 'user', 'step', 'Normal', a.on ? 'Cordon' : 'Uncordon', `Node/${n.name}`, `kubectl ${a.on ? 'cordon' : 'uncordon'} ${n.name}`);
      apiWrite(st, `Node/${n.name}`, 'patch spec.unschedulable');
      log(st, 'controller-manager', 'event', 'Normal', a.on ? 'NodeNotSchedulable' : 'NodeSchedulable', `Node/${n.name}`, `Node ${n.name} status is now: ${a.on ? 'NodeNotSchedulable' : 'NodeSchedulable'}`, n.name);
      break;
    }
    case 'drain': {
      const n = node(a.node); n.unschedulable = true;
      log(st, 'user', 'step', 'Normal', 'Drain', `Node/${n.name}`, `kubectl drain ${n.name} --ignore-daemonsets`);
      apiWrite(st, `Node/${n.name}`, 'patch spec.unschedulable=true (cordon) → 이어서 Pod마다 Eviction 요청');
      if (!st.draining.includes(n.name)) st.draining.push(n.name);
      evictFromDrains(st); // kubectl sends the evictions right away; refused ones are retried
      break;
    }
    case 'taint': {
      const n = node(a.node); const t = a.taint; const s = `${t.key}${t.value ? '=' + t.value : ''}:${t.effect}`;
      n.taints = n.taints.filter((x) => !(x.key === t.key && x.effect === t.effect));
      if (a.on) n.taints.push(t);
      log(st, 'user', 'step', 'Normal', a.on ? 'Taint' : 'Untaint', `Node/${n.name}`, `kubectl taint nodes ${n.name} ${s}${a.on ? '' : '-'}`, n.name);
      apiWrite(st, `Node/${n.name}`, 'patch spec.taints'); break;
    }
    case 'setTemplate': {
      const d = dep(a.deployment);
      if (a.tolerations) d.tolerations = a.tolerations;
      if (a.nodeSelector) d.nodeSelector = a.nodeSelector;
      log(st, 'user', 'step', 'Normal', 'Patch', `Deployment/${d.name}`, `kubectl patch deployment ${d.name} -p '{"spec":{"template":{"spec":${JSON.stringify({ ...(a.tolerations ? { tolerations: a.tolerations } : {}), ...(a.nodeSelector ? { nodeSelector: a.nodeSelector } : {}) })}}}}'`);
      apiWrite(st, `Deployment/${d.name}`, 'patch spec.template (Pod 템플릿 변경 → 롤아웃)'); d.progressAt = st.t; d.deadlineReported = false; break;
    }
    case 'createHPA': {
      st.hpa = { min: a.min, max: a.max, target: a.target, recs: [], lastUtil: null, lastDesired: null, limited: false };
      log(st, 'user', 'step', 'Normal', 'Autoscale', 'HorizontalPodAutoscaler/web', `kubectl autoscale deployment web --cpu-percent=${a.target} --min=${a.min} --max=${a.max}`);
      apiWrite(st, 'HorizontalPodAutoscaler/web', 'create'); break;
    }
    case 'deleteHPA': st.hpa = null; log(st, 'user', 'step', 'Normal', 'Delete', 'HorizontalPodAutoscaler/web', 'kubectl delete hpa web'); break;
    case 'setLoad': st.load = Math.max(0, Math.min(6000, a.load)); log(st, 'user', 'step', 'Normal', 'Load', 'Service/web', `트래픽 ${st.load} req/s로 변경 (실습용 부하 — kubectl 명령 아님)`); break;
    case 'createPDB': {
      st.pdb = { minAvailable: a.minAvailable };
      log(st, 'user', 'step', 'Normal', 'Apply', 'PodDisruptionBudget/web', `kubectl create pdb web --selector=app=web --min-available=${a.minAvailable}`);
      apiWrite(st, 'PodDisruptionBudget/web', 'create'); break;
    }
    case 'deletePDB': st.pdb = null; log(st, 'user', 'step', 'Normal', 'Delete', 'PodDisruptionBudget/web', 'kubectl delete pdb web'); break;
    case 'nodeDown': {
      const n = node(a.node); if (!n.ready) return st;
      n.ready = false; n.notReadyAt = st.t;
      log(st, 'user', 'step', 'Warning', 'PowerOff', `Node/${n.name}`, `${n.name} 전원 차단 (실습용 장애 주입 — kubectl 명령 아님)`, n.name);
      break;
    }
    case 'nodeUp': {
      const n = node(a.node); if (n.ready) return st;
      n.ready = true; n.notReadyAt = null; n.taints = n.taints.filter((t) => t.key !== UNREACHABLE);
      log(st, 'user', 'step', 'Normal', 'PowerOn', `Node/${n.name}`, `${n.name} 복구`, n.name);
      log(st, 'kubelet', 'event', 'Normal', 'NodeReady', `Node/${n.name}`, `Node ${n.name} status is now: NodeReady`, n.name);
      log(st, 'controller-manager', 'step', 'Normal', 'RemoveTaint', `Node/${n.name}`, `taint ${UNREACHABLE} 제거`, n.name);
      break;
    }
    case 'addNode': {
      const i = st.nodes.length; const n = mkNode(i, 'worker', `worker-${i}`); st.nodes.push(n);
      log(st, 'user', 'step', 'Normal', 'Join', `Node/${n.name}`, `kubeadm join … (새 워커 ${n.name})`, n.name);
      log(st, 'kubelet', 'step', 'Normal', 'Register', `Node/${n.name}`, 'kubelet이 API Server에 Node 객체를 등록하고 Lease 갱신 시작', n.name);
      log(st, 'kubelet', 'event', 'Normal', 'NodeReady', `Node/${n.name}`, `Node ${n.name} status is now: NodeReady`, n.name);
      break;
    }
    case 'setSelector': {
      const s = st.services.find((x) => x.name === a.service)!; s.selector = a.selector;
      log(st, 'user', 'step', 'Normal', 'Patch', `Service/${s.name}`, `kubectl patch service ${s.name} -p '{"spec":{"selector":${JSON.stringify(a.selector)}}}'`);
      apiWrite(st, `Service/${s.name}`, 'patch spec.selector'); break;
    }
  }
  return st;
}

function terminate(st: SimState, p: SimPod, deleteAt = st.t + 1) { p.status = 'Terminating'; p.ready = false; p.deleteAt = deleteAt; }

export const tplKey = (t: Template) => JSON.stringify([t.image, t.tolerations, Object.entries(t.nodeSelector).sort()]);
export const tolerates = (tols: Toleration[], t: Taint) => tols.some((o) => (!o.effect || o.effect === t.effect) && (o.operator === 'Exists' ? !o.key || o.key === t.key : o.key === t.key && (o.value ?? '') === (t.value ?? '')));
/** Every Pod gets these from the DefaultTolerationSeconds admission plugin (300s, handled by TIMING.evictAfter). */
const DEFAULT_TOLS: Toleration[] = [{ key: 'node.kubernetes.io/not-ready', operator: 'Exists', effect: 'NoExecute' }, { key: UNREACHABLE, operator: 'Exists', effect: 'NoExecute' }];
export const taintStr = (t: Taint) => `{${t.key}: ${t.value ?? ''}}`;

/** PodDisruptionBudget status as the disruption controller computes it. */
export function pdbStatus(st: SimState) {
  if (!st.pdb) return null;
  const healthy = st.pods.filter((p) => p.deployment === 'web' && live(p) && p.ready).length;
  return { minAvailable: st.pdb.minAvailable, currentHealthy: healthy, desiredHealthy: st.pdb.minAvailable, disruptionsAllowed: Math.max(0, healthy - st.pdb.minAvailable) };
}

/** kubectl drain: one Eviction per pod; the API server refuses (429) when the PDB has no disruptions left. */
function evictFromDrains(st: SimState) {
  const ps = pdbStatus(st);
  let allowed = ps ? ps.currentHealthy - ps.desiredHealthy : Infinity; // may go negative: then even unhealthy pods are protected
  for (const name of [...st.draining]) {
    const pods = st.pods.filter((x) => x.node === name && live(x));
    if (!pods.length) { st.draining = st.draining.filter((x) => x !== name); log(st, 'user', 'step', 'Normal', 'Drained', `Node/${name}`, `node/${name} drained`, name); continue; }
    for (const p of pods) {
      // unhealthyPodEvictionPolicy IfHealthyBudget (default): a not-ready pod may go only while the app still meets the budget
      if (allowed > 0 || (!p.ready && allowed >= 0)) {
        log(st, 'api-server', 'step', 'Normal', 'Evicted', `Pod/${p.name}`, st.pdb ? `Eviction 허용 — PDB disruptionsAllowed ${allowed === Infinity ? '' : allowed} → ${p.ready ? allowed - 1 : allowed}` : 'Eviction 허용 (PDB 없음)', name);
        if (p.ready) allowed--; terminate(st, p);
      } else if (st.t - (st.blockedAt[p.name] ?? -99) >= TIMING.drainRetry) {
        st.blockedAt[p.name] = st.t;
        log(st, 'api-server', 'step', 'Warning', 'EvictionBlocked', `Pod/${p.name}`, `error when evicting pods/"${p.name}" -n "${NS}" (will retry after 5s): Cannot evict pod as it would violate the pod's disruption budget. (HTTP 429)`, name);
      }
    }
  }
}

function hpaController(st: SimState) {
  const h = st.hpa; const d = st.deployments[0];
  const ready = st.pods.filter((p) => p.deployment === d.name && live(p) && p.ready);
  const util = ready.length ? Math.round((100 * Math.min((st.load * CPU_PER_RPS) / ready.length, 4 * d.cpu)) / d.cpu) : null;
  st.history.push({ t: st.t, load: st.load, util, replicas: d.replicas, ready: ready.length });
  if (st.history.length > 90) st.history.shift();
  if (!h) return;
  h.lastUtil = util;
  if (util === null) return; // no metrics yet → HPA does nothing (condition ScalingActive=False)
  const cur = d.replicas; const ratio = util / h.target;
  let desired = Math.abs(ratio - 1) <= 0.1 ? cur : Math.ceil(cur * ratio);
  if (desired > cur) desired = Math.min(desired, Math.max(cur * 2, cur + 4)); // default scaleUp policies
  h.recs.push({ t: st.t, n: desired }); h.recs = h.recs.filter((r) => st.t - r.t < TIMING.hpaWindow);
  if (desired < cur) desired = Math.max(...h.recs.map((r) => r.n)); // scale-down stabilization window: highest recent recommendation
  const clamped = Math.max(h.min, Math.min(h.max, desired));
  h.limited = clamped !== desired; h.limitReason = clamped < desired ? 'TooManyReplicas' : clamped > desired ? 'TooFewReplicas' : null; h.lastDesired = desired;
  if (clamped !== cur) {
    log(st, 'controller-manager', 'event', 'Normal', 'SuccessfulRescale', 'HorizontalPodAutoscaler/web', `New size: ${clamped}; reason: ${clamped > cur ? 'cpu resource utilization (percentage of request) above target' : 'All metrics below target'}`);
    log(st, 'api-server', 'step', 'Normal', 'Scale', 'Deployment/web', `HPA가 scale 서브리소스로 spec.replicas ${cur} → ${clamped} (현재 ${util}% / 목표 ${h.target}%)`);
    d.replicas = clamped;
  }
}

function taintEviction(st: SimState) {
  for (const n of st.nodes) for (const t of n.taints.filter((x) => x.effect === 'NoExecute' && x.key !== UNREACHABLE)) {
    for (const p of st.pods.filter((x) => x.node === n.name && live(x) && !tolerates([...x.tolerations, ...DEFAULT_TOLS], t))) {
      log(st, 'controller-manager', 'event', 'Normal', 'TaintManagerEviction', `Pod/${p.name}`, `Marking for deletion Pod ${NS}/${p.name} (NoExecute taint ${taintStr(t)}를 허용하지 않음)`, n.name);
      terminate(st, p);
    }
  }
}

// ── controllers, run in order each tick
export function tick(prev: SimState): SimState {
  const st = clone(prev); st.t++;
  nodeLifecycle(st);
  taintEviction(st);
  evictFromDrains(st);
  hpaController(st);
  for (const d of st.deployments) deploymentController(st, d);
  for (const r of st.replicasets) replicaSetController(st, r);
  scheduler(st);
  for (const n of st.nodes) kubelet(st, n);
  endpointSlices(st);
  return st;
}
export function run(st: SimState, ticks: number) { for (let i = 0; i < ticks; i++) st = tick(st); return st; }

function nodeLifecycle(st: SimState) {
  for (const n of st.nodes) {
    if (n.ready) continue;
    if (!n.taints.some((t) => t.key === UNREACHABLE)) {
      n.taints.push({ key: UNREACHABLE, effect: 'NoSchedule' }, { key: UNREACHABLE, effect: 'NoExecute' });
      log(st, 'controller-manager', 'event', 'Normal', 'NodeNotReady', `Node/${n.name}`, `Node ${n.name} status is now: NodeNotReady (Lease 갱신 끊김)`, n.name);
      log(st, 'controller-manager', 'step', 'Normal', 'Taint', `Node/${n.name}`, `taint ${UNREACHABLE}:NoSchedule,NoExecute 추가 · 이 노드 Pod의 Ready=False`, n.name);
      for (const p of st.pods.filter((x) => x.node === n.name)) p.ready = false;
    }
    if (st.t - (n.notReadyAt ?? st.t) === TIMING.evictAfter) {
      for (const p of st.pods.filter((x) => x.node === n.name && live(x))) {
        log(st, 'controller-manager', 'event', 'Normal', 'TaintManagerEviction', `Pod/${p.name}`, `Marking for deletion Pod ${NS}/${p.name} (tolerationSeconds 300 경과)`, n.name);
        terminate(st, p, Infinity); // kubelet is unreachable: stays Terminating until the node returns
      }
    }
  }
}

function deploymentController(st: SimState, d: SimDeployment) {
  const rss = st.replicasets.filter((r) => r.deployment === d.name);
  const maxRev = Math.max(0, ...rss.map((r) => r.revision));
  const key = tplKey(d);
  let nrs = rss.find((r) => tplKey(r.tpl) === key);
  if (!nrs) {
    const tpl: Template = structuredClone({ image: d.image, tolerations: d.tolerations, nodeSelector: d.nodeSelector });
    nrs = { name: `${d.name}-${hash(key + d.cpu + d.mem).slice(0, 9)}`, deployment: d.name, revision: maxRev + 1, image: d.image, tpl, replicas: 0 };
    st.replicasets.push(nrs); rss.push(nrs);
    log(st, 'controller-manager', 'step', 'Normal', 'NewReplicaSet', `ReplicaSet/${nrs.name}`, `Pod 템플릿이 바뀌어 새 ReplicaSet 생성 — 리비전 ${nrs.revision} (해시가 템플릿 전체로 계산됨)`);
    d.progressAt = st.t;
  } else if (nrs.revision !== maxRev) {
    nrs.revision = maxRev + 1; // rollback reuses the old ReplicaSet with a new revision number
    log(st, 'controller-manager', 'step', 'Normal', 'ReuseReplicaSet', `ReplicaSet/${nrs.name}`, `같은 템플릿의 기존 ReplicaSet을 재사용 — 리비전 ${nrs.revision}로 승격`);
    d.progressAt = st.t;
  }
  d.revision = nrs.revision;
  const olds = rss.filter((r) => r !== nrs && r.replicas > 0).sort((a, b) => a.revision - b.revision);
  const scale = (r: SimRS, n: number) => {
    if (n === r.replicas) return;
    log(st, 'controller-manager', 'event', 'Normal', 'ScalingReplicaSet', `Deployment/${d.name}`, `Scaled ${n > r.replicas ? 'up' : 'down'} replica set ${r.name} from ${r.replicas} to ${n}`);
    r.replicas = n; d.progressAt = st.t;
  };
  if (!olds.length) { scale(nrs, d.replicas); }
  else {
    const { surge, unavail } = rolloutBounds(d);
    const readyOf = (r: SimRS) => st.pods.filter((p) => p.rs === r.name && live(p) && p.ready).length;
    const total = rss.reduce((a, r) => a + r.replicas, 0);
    if (nrs.replicas < d.replicas) { const up = Math.min(d.replicas, nrs.replicas + Math.max(0, d.replicas + surge - total)); if (up > nrs.replicas) scale(nrs, up); }
    const minAvail = d.replicas - unavail;
    const allPods = rss.reduce((a, r) => a + r.replicas, 0);
    const newUnavailable = nrs.replicas - readyOf(nrs);
    let maxScaledDown = allPods - minAvail - newUnavailable;
    if (maxScaledDown > 0) {
      // 1) clean up unhealthy old replicas first (they serve nobody)
      for (const r of olds) {
        const unhealthy = r.replicas - readyOf(r); const n = Math.min(maxScaledDown, unhealthy);
        if (n > 0) { scale(r, r.replicas - n); maxScaledDown -= n; }
      }
      // 2) then healthy ones, keeping at least minAvailable ready pods
      let budget = st.pods.filter((p) => p.deployment === d.name && live(p) && p.ready).length - minAvail;
      for (const r of olds) { const n = Math.min(r.replicas, budget); if (n > 0) { scale(r, r.replicas - n); budget -= n; } }
    }
  }
  const done = nrs.replicas === d.replicas && readyOf2(st, nrs) === d.replicas && rss.every((r) => r === nrs || r.replicas === 0);
  if (done) d.progressAt = st.t;
  else if (!d.deadlineReported && st.t - d.progressAt >= TIMING.progressDeadline) {
    d.deadlineReported = true;
    log(st, 'controller-manager', 'event', 'Warning', 'ProgressDeadlineExceeded', `Deployment/${d.name}`, `ReplicaSet "${nrs.name}" has timed out progressing. (progressDeadlineSeconds 600 초과 — 롤아웃은 멈추지만 기존 Pod는 계속 서비스)`);
  }
}
const readyOf2 = (st: SimState, r: SimRS) => st.pods.filter((p) => p.rs === r.name && live(p) && p.ready).length;

function replicaSetController(st: SimState, r: SimRS) {
  const d = st.deployments.find((x) => x.name === r.deployment)!;
  const mine = st.pods.filter((p) => p.rs === r.name && live(p));
  const diff = r.replicas - mine.length;
  for (let i = 0; i < diff; i++) {
    st.seq++;
    const p: SimPod = { name: `${r.name}-${suffix(r.name + st.seq)}`, deployment: r.deployment, rs: r.name, node: null, status: 'Pending', ready: false, image: r.image, cpu: d.cpu, mem: d.mem, labels: { ...d.labels, 'pod-template-hash': r.name.slice(r.deployment.length + 1) }, since: st.t, created: st.t, restarts: 0, ip: null, sched: null, lastSchedMsg: null, deleteAt: null, tolerations: structuredClone(r.tpl.tolerations), nodeSelector: { ...r.tpl.nodeSelector } };
    st.pods.push(p);
    log(st, 'controller-manager', 'event', 'Normal', 'SuccessfulCreate', `ReplicaSet/${r.name}`, `Created pod: ${p.name}`);
  }
  if (diff < 0) {
    // Same preference order as the ReplicaSet controller: unscheduled < pending < not ready < newest
    const rank = (p: SimPod) => (p.node ? 1 : 0) * 4 + (p.status === 'Running' ? 2 : 0) + (p.ready ? 1 : 0);
    const victims = [...mine].sort((a, b) => rank(a) - rank(b) || b.created - a.created).slice(0, -diff);
    for (const p of victims) { terminate(st, p); log(st, 'controller-manager', 'event', 'Normal', 'SuccessfulDelete', `ReplicaSet/${r.name}`, `Deleted pod: ${p.name}`); }
  }
}

function scheduler(st: SimState) {
  for (const p of st.pods.filter((x) => !x.node && x.status === 'Pending')) {
    const results: SchedResult[] = st.nodes.map((n) => {
      // Filter plugins in kube-scheduler order: NodeUnschedulable → TaintToleration → NodeAffinity → NodeResourcesFit
      if (n.unschedulable) return { node: n.name, ok: false, reason: 'node(s) were unschedulable' };
      const bad = n.taints.find((t) => !tolerates([...p.tolerations, ...DEFAULT_TOLS], t));
      if (bad) return { node: n.name, ok: false, reason: `node(s) had untolerated taint ${taintStr(bad)}` };
      if (!Object.entries(p.nodeSelector).every(([k, v]) => n.labels[k] === v)) return { node: n.name, ok: false, reason: "node(s) didn't match Pod's node affinity/selector" };
      const u = used(st, n.name);
      if (u.cpu + p.cpu > n.cpu) return { node: n.name, ok: false, reason: 'Insufficient cpu' };
      if (u.mem + p.mem > n.mem) return { node: n.name, ok: false, reason: 'Insufficient memory' };
      const sameApp = st.pods.filter((x) => x.node === n.name && live(x) && x.deployment === p.deployment).length;
      // LeastAllocated (free fraction after placement) + a small spread term (default PodTopologySpread)
      const score = Math.round(100 * (((n.cpu - u.cpu - p.cpu) / n.cpu + (n.mem - u.mem - p.mem) / n.mem) / 2) - 10 * sameApp);
      return { node: n.name, ok: true, reason: '조건 통과', score };
    });
    p.sched = results;
    const fit = results.filter((r) => r.ok).sort((a, b) => b.score! - a.score! || a.node.localeCompare(b.node));
    if (!fit.length) {
      const counts = new Map<string, number>(); for (const r of results) counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1);
      const msg = `0/${st.nodes.length} nodes are available: ${[...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${v} ${k}`).join(', ')}.`;
      if (msg !== p.lastSchedMsg) log(st, 'scheduler', 'event', 'Warning', 'FailedScheduling', `Pod/${p.name}`, msg);
      p.lastSchedMsg = msg; continue;
    }
    p.node = fit[0].node; p.status = 'ContainerCreating'; p.since = st.t;
    log(st, 'scheduler', 'event', 'Normal', 'Scheduled', `Pod/${p.name}`, `Successfully assigned ${NS}/${p.name} to ${p.node}`, p.node);
    log(st, 'api-server', 'step', 'Normal', 'Binding', `Pod/${p.name}`, `spec.nodeName=${p.node} 저장 (Binding) → 해당 노드 kubelet이 watch로 감지`, p.node);
  }
}

function kubelet(st: SimState, n: SimNode) {
  if (!n.ready) return; // unreachable: nothing on this node changes until it returns
  const age = (p: SimPod) => st.t - p.since;
  for (const p of st.pods.filter((x) => x.node === n.name)) {
    const obj = `Pod/${p.name}`;
    if (p.status === 'Terminating') {
      if (st.t >= (p.deleteAt ?? 0) || p.deleteAt === Infinity) {
        log(st, 'kubelet', 'event', 'Normal', 'Killing', obj, 'Stopping container web (SIGTERM → grace period)', n.name);
        st.pods = st.pods.filter((x) => x !== p);
      }
      continue;
    }
    if (p.status === 'ContainerCreating' && age(p) >= 1) {
      if (pullFails(p.image)) { p.status = 'ErrImagePull'; p.since = st.t; log(st, 'kubelet', 'event', 'Warning', 'Failed', obj, `Failed to pull image "${p.image}": manifest unknown: not found`, n.name); continue; }
      p.ip = `10.244.${n.index}.${n.nextIp++}`;
      log(st, 'kubelet', 'step', 'Normal', 'CNI', obj, `컨테이너 런타임이 샌드박스 생성 → CNI가 Pod IP ${p.ip} 할당`, n.name);
      log(st, 'kubelet', 'event', 'Normal', 'Pulled', obj, `Container image "${p.image}" already present on machine`, n.name);
      log(st, 'kubelet', 'event', 'Normal', 'Started', obj, 'Started container web', n.name);
      p.status = 'Running'; p.since = st.t; continue;
    }
    if (p.status === 'ErrImagePull' && age(p) >= 2) { p.status = 'ImagePullBackOff'; p.since = st.t; log(st, 'kubelet', 'event', 'Warning', 'BackOff', obj, `Back-off pulling image "${p.image}"`, n.name); continue; }
    if (p.status === 'Running' && !p.ready && age(p) >= 1) {
      if (crashes(p.image)) { p.status = 'CrashLoopBackOff'; p.restarts++; p.since = st.t; log(st, 'kubelet', 'event', 'Warning', 'BackOff', obj, 'Back-off restarting failed container web (exit code 1)', n.name); continue; }
      p.ready = true; log(st, 'kubelet', 'step', 'Normal', 'Ready', obj, 'readinessProbe 성공 → Pod 조건 Ready=True 보고', n.name);
    }
    if (p.status === 'CrashLoopBackOff' && age(p) >= TIMING.crashBackoff * Math.min(p.restarts, 4)) { p.status = 'Running'; p.since = st.t; log(st, 'kubelet', 'event', 'Normal', 'Started', obj, `Started container web (재시작 ${p.restarts}회)`, n.name); }
  }
}

function endpointSlices(st: SimState) {
  for (const s of st.services) {
    const sel = Object.entries(s.selector);
    const eps: Endpoint[] = st.pods.filter((p) => p.ip && p.node && sel.every(([k, v]) => p.labels[k] === v))
      .map((p) => ({ pod: p.name, ip: p.ip!, node: p.node!, ready: p.ready && live(p) })).sort((a, b) => a.pod.localeCompare(b.pod));
    if (JSON.stringify(eps) === JSON.stringify(s.endpoints)) continue;
    s.endpoints = eps; const r = eps.filter((e) => e.ready).length;
    log(st, 'controller-manager', 'step', 'Normal', 'EndpointSlice', `Service/${s.name}`, `EndpointSlice 갱신: ready ${r}/${eps.length}${sel.length ? '' : ' (selector 없음)'}`);
    log(st, 'kube-proxy', 'step', 'Normal', 'SyncRules', `Service/${s.name}`, `모든 노드의 kube-proxy가 ${s.clusterIP}:${s.port} → ready 엔드포인트 ${r}개로 규칙 갱신`);
  }
}

// ── read helpers for UI and lesson checks
export const depPods = (st: SimState, d = 'web') => st.pods.filter((p) => p.deployment === d && live(p));
export const readyCount = (st: SimState, d = 'web') => depPods(st, d).filter((p) => p.ready).length;
export const isLive = live;
export const nodeUsage = used;
