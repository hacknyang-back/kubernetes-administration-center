// Guided practice lessons on top of the Cube Sandbox. Each step completes from SIMULATOR STATE
// (what the student did and how the cluster reacted), not from button clicks.
import { type SimState, type SimAction, type Preset, readyCount, depPods, isLive, pdbStatus } from './sim.ts';
import { flowAllowed, hasPolicy, POLICY_LIBRARY, type NetpolLab } from './netpol-lab.ts';
import { probeResult, RBAC_LIBRARY, type RbacLab } from './rbac.ts';
import { pvcOf, pvOf, type StorageState } from './storage-sim.ts';

/** Which interactive engine a lesson runs on (see engines.ts). */
export type EngineId = 'cluster' | 'netpol' | 'rbac' | 'storage';
/** `selected` = what the student clicked (pod / flow / probe), used by "look at this" steps. */
export type UiCtx = { selectedPod: string | null; selected?: string | null };
export type LessonStep = {
  title: string; body: string; task: string; kubectl?: string;
  /** data-coach key of the control the student should use — the UI makes it pulse */
  coach?: string;
  done: (st: any, ui: UiCtx) => boolean;
  /** what "보여 주기" performs (also used by tests to prove the lesson is completable) */
  solve?: (st: any) => any | { select: string } | null;
};
export type Track = '컨트롤 루프' | '스케줄링' | '네트워크' | '스토리지' | '보안' | '운영';
export type Lesson = { id: string; title: string; summary: string; level: '입문' | '기초' | '운영'; minutes: number; engine?: EngineId; track: Track; preset: Preset; concepts: string[]; refs: string[]; steps: LessonStep[]; real?: { label: string; href: string }[]; caveats?: string[] };

const userDid = (st: SimState, reason: string) => st.log.some((e) => e.actor === 'user' && e.reason === reason);
const allReady = (st: SimState) => readyCount(st) === st.deployments[0].replicas && depPods(st).length === st.deployments[0].replicas;
const epReady = (st: SimState) => st.services[0].endpoints.filter((e) => e.ready).length;
const firstPod = (st: SimState) => depPods(st).find((p) => p.ready)?.name ?? null;
const busiestWorker = (st: SimState) => st.nodes.filter((n) => n.role === 'worker' && n.ready).map((n) => ({ n: n.name, c: depPods(st).filter((p) => p.node === n.name).length })).sort((a, b) => b.c - a.c)[0]?.n;

const converge: LessonStep = {
  title: '원하는 상태에 도달하기', task: '▶ 재생을 누르고 모든 Pod가 Ready(초록)가 될 때까지 지켜보세요.', coach: 'play',
  body: '방금 Deployment를 적용했습니다. API Server는 이 "원하는 상태"를 etcd에 저장할 뿐 직접 Pod를 만들지 않습니다. Controller Manager가 ReplicaSet과 Pod 객체를 만들고, Scheduler가 노드를 고르고, 그 노드의 kubelet이 컨테이너를 실행합니다. 위쪽 컴포넌트가 깜빡이는 순서를 보세요.',
  done: (st) => allReady(st), solve: () => null,
};

export const LESSONS: Lesson[] = [
  {
    id: 'self-healing', track: '컨트롤 루프', real: [{ label: 'Deployment 목록', href: '#/r/apps/v1/deployments' }, { label: '이벤트 타임라인', href: '#/events' }], title: 'Pod가 죽으면? — 원하는 상태와 자가 치유', level: '입문', minutes: 5, preset: {},
    summary: 'Pod를 지워도 다시 생기는 이유를 컨트롤러 루프로 이해합니다.', concepts: ['Deployment', 'ReplicaSet', 'Controller', 'Reconcile'], refs: ['k8s-deployment', 'k8s-controller'],
    steps: [
      converge,
      { title: 'Pod 하나 삭제하기', coach: 'pod', task: 'Running 중인 Pod 하나를 클릭하고 "Pod 삭제"를 누르세요.', kubectl: 'kubectl delete pod <pod 이름>',
        body: '사람이 Pod를 지우면 실제 상태(Pod 2개)가 원하는 상태(3개)와 달라집니다.', done: (st) => userDid(st, 'Delete'), solve: (st) => ({ type: 'deletePod', pod: firstPod(st)! }) },
      { title: 'ReplicaSet이 다시 채우는 것 관찰', coach: 'play', task: '재생해서 새 Pod가 만들어지고 다시 3개가 Ready가 되는 것을 확인하세요.',
        body: 'ReplicaSet 컨트롤러는 "내 selector에 맞는 Pod 수 = replicas"를 계속 비교(reconcile)합니다. 차이가 생기면 SuccessfulCreate 이벤트와 함께 새 Pod를 만듭니다. 새 Pod는 이름도, IP도 다릅니다 — 그래서 Pod IP 대신 Service를 써야 합니다.',
        done: (st) => userDid(st, 'Delete') && allReady(st) && st.log.filter((e) => e.reason === 'SuccessfulCreate').length >= 4, solve: () => null },
    ],
  },
  {
    id: 'scheduling', track: '스케줄링', real: [{ label: '진단 센터 (Pending 원인)', href: '#/diagnose' }, { label: '노드 목록', href: '#/r/core/v1/nodes' }], title: '스케줄러는 어떻게 노드를 고를까', level: '기초', minutes: 7, preset: {},
    summary: 'Filter → Score 과정과 FailedScheduling 메시지 읽는 법, 노드 추가로 해결하기.', concepts: ['Scheduler', 'requests', 'Taint', 'FailedScheduling'], refs: ['k8s-scheduler', 'k8s-resources', 'k8s-taints'],
    steps: [
      converge,
      { title: '용량보다 많이 늘리기', coach: 'replicas', task: 'replicas를 15로 늘리세요. (워커 3대 × CPU 1000m, Pod 하나 requests 250m)', kubectl: 'kubectl scale deployment web --replicas=15',
        body: '스케줄러는 실제 사용량이 아니라 requests 합계로 자리를 계산합니다. 워커 한 대에 250m Pod는 최대 4개입니다.',
        done: (st) => st.deployments[0].replicas >= 13 && st.log.some((e) => e.reason === 'FailedScheduling'), solve: () => ({ type: 'scale', deployment: 'web', replicas: 15 }) },
      { title: 'Pending Pod의 Filter 결과 보기', coach: 'pending', task: '노드에 배치되지 못한 Pending Pod(점선)를 클릭해 노드별 탈락 이유를 확인하세요.',
        body: '"0/4 nodes are available: 3 Insufficient cpu, 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }" — 4대 중 워커 3대는 CPU 부족, Control Plane은 taint 때문에 제외되었다는 뜻입니다. kubectl describe pod의 Events에 같은 문장이 나옵니다.',
        done: (st, ui) => !!ui.selectedPod && depPods(st).some((p) => p.name === ui.selectedPod && !p.node), solve: (st) => ({ select: depPods(st).find((p) => !p.node)!.name }) },
      { title: '노드를 추가해 해결하기', coach: 'add-node', task: '"노드 추가"로 워커를 하나 늘리고 Pending Pod가 배치되는지 보세요.', kubectl: 'kubeadm join …',
        body: '새 노드의 kubelet이 Node 객체를 등록하면 스케줄러는 다음 시도에서 그 노드를 후보로 넣습니다. (실제 클러스터에서는 Cluster Autoscaler가 이 일을 자동화하기도 합니다.)',
        done: (st) => st.nodes.length > 4 && allReady(st), solve: (st) => (st.nodes.length > 4 ? null : { type: 'addNode' }) },
    ],
  },
  {
    id: 'rolling-update', track: '컨트롤 루프', real: [{ label: 'Deployment 상세의 롤아웃 이력', href: '#/r/apps/v1/deployments' }], title: '롤링 업데이트와 롤백', level: '기초', minutes: 8, preset: { replicas: 4 },
    summary: 'maxSurge/maxUnavailable이 서비스 중단 없이 버전을 바꾸는 방법, 잘못된 이미지에서 롤백.', concepts: ['RollingUpdate', 'ReplicaSet 리비전', 'ImagePullBackOff', 'rollout undo'], refs: ['k8s-deployment', 'k8s-deployment-failed'],
    steps: [
      converge,
      { title: '새 버전으로 업데이트', coach: 'image', task: '이미지를 nginx:1.28로 바꾸고 ReplicaSet 두 개의 Pod 수가 어떻게 바뀌는지 보세요.', kubectl: 'kubectl set image deployment/web web=nginx:1.28',
        body: '템플릿이 바뀌면 새 ReplicaSet(리비전 2)이 생깁니다. 기본값 maxSurge 25%(=1), maxUnavailable 25%(=1)이라 Pod는 최대 5개까지 늘고, Ready는 3개 아래로 내려가지 않습니다. 오른쪽 Service 엔드포인트는 계속 채워져 있습니다.',
        done: (st) => depPods(st).every((p) => p.image === 'nginx:1.28') && allReady(st), solve: (st) => (st.deployments[0].image === 'nginx:1.28' ? null : { type: 'setImage', deployment: 'web', image: 'nginx:1.28' }) },
      { title: '잘못된 이미지 배포', coach: 'image', task: '이미지를 오타가 있는 nginx:1.28-typo로 바꾸세요.', kubectl: 'kubectl set image deployment/web web=nginx:1.28-typo',
        body: '새 Pod는 ErrImagePull → ImagePullBackOff에 머뭅니다. 새 Pod가 Ready가 아니므로 컨트롤러는 기존 Pod를 더 줄이지 않습니다 — 롤아웃은 멈추지만 서비스는 유지됩니다. 오래 지나면 ProgressDeadlineExceeded가 기록됩니다.',
        done: (st) => depPods(st).some((p) => p.status === 'ImagePullBackOff') && epReady(st) >= 3, solve: (st) => (st.deployments[0].image.includes('typo') ? null : { type: 'setImage', deployment: 'web', image: 'nginx:1.28-typo' }) },
      { title: '롤백하기', coach: 'rollback', task: '"롤백"을 눌러 이전 리비전으로 되돌리세요.', kubectl: 'kubectl rollout undo deployment/web',
        body: '롤백은 새 ReplicaSet을 만들지 않고 이전 템플릿의 ReplicaSet을 다시 키웁니다(리비전 번호만 새로 받음). 실패한 Pod는 정리됩니다.',
        done: (st) => userDid(st, 'Rollback') && allReady(st) && depPods(st).every((p) => !p.image.includes('typo')), solve: (st) => (userDid(st, 'Rollback') ? null : { type: 'rollback', deployment: 'web' }) },
    ],
  },
  {
    id: 'node-failure', track: '운영', real: [{ label: '노드 목록', href: '#/r/core/v1/nodes' }, { label: '클러스터 토폴로지', href: '#/topology' }], title: '노드가 꺼지면 무슨 일이 일어날까', level: '운영', minutes: 7, preset: {},
    summary: 'NotReady → taint → 축출 → 다른 노드에서 재생성, 그리고 엔드포인트에서 즉시 빠지는 과정.', concepts: ['Node Lease', 'NotReady', 'Taint 기반 축출', 'EndpointSlice'], refs: ['k8s-nodes', 'k8s-taints'],
    steps: [
      converge,
      { title: '워커 노드 장애 내기', coach: 'node-menu', task: 'Pod가 있는 워커 노드 메뉴에서 "장애 발생"을 누르세요.',
        body: 'kubelet이 Lease 갱신을 멈추면 Controller Manager(노드 수명 주기 컨트롤러)가 Node를 NotReady로 바꾸고 unreachable taint를 붙입니다. 그 노드 Pod는 Ready=False가 되어 Service 엔드포인트에서 바로 빠집니다.',
        done: (st) => st.nodes.some((n) => !n.ready), solve: (st) => ({ type: 'nodeDown', node: busiestWorker(st)! }) },
      { title: '축출과 재생성 기다리기', coach: 'play', task: '재생하고 Pod가 다른 노드에서 다시 3개 Ready가 될 때까지 보세요.',
        body: 'Pod에는 기본으로 unreachable taint를 300초 견디는 toleration이 붙습니다(샌드박스에서는 6틱으로 압축). 시간이 지나면 TaintManagerEviction으로 삭제 표시되고, ReplicaSet이 새 Pod를 만듭니다. 꺼진 노드의 Pod는 kubelet이 응답할 때까지 Terminating으로 남습니다.',
        done: (st) => allReady(st) && depPods(st).every((p) => st.nodes.find((n) => n.name === p.node)?.ready), solve: () => null },
      { title: '노드 복구', coach: 'node-menu', task: '꺼진 노드를 "복구"하세요. 남아 있던 Terminating Pod가 정리됩니다.',
        body: '돌아온 kubelet은 API Server의 상태(이미 삭제 예정)를 보고 남은 컨테이너를 정리합니다. 기존 Pod가 원래 노드로 돌아가지는 않습니다 — 스케줄링은 새 Pod에만 일어납니다.',
        done: (st) => st.nodes.every((n) => n.ready) && !st.pods.some((p) => !isLive(p)), solve: (st) => { const n = st.nodes.find((x) => !x.ready); return n ? { type: 'nodeUp', node: n.name } : null; } },
    ],
  },
  {
    id: 'service', track: '네트워크', real: [{ label: '토폴로지 · 트래픽 따라가기', href: '#/topology' }, { label: 'EndpointSlice 목록', href: '#/r/discovery.k8s.io/v1/endpointslices' }], title: 'Service와 EndpointSlice', level: '입문', minutes: 5, preset: {},
    summary: 'Service가 selector로 Pod를 찾고, Ready한 Pod만 트래픽을 받는 원리.', concepts: ['Service', 'selector', 'EndpointSlice', 'kube-proxy'], refs: ['k8s-service', 'k8s-endpointslices'],
    steps: [
      converge,
      { title: 'selector 오타 내기', coach: 'selector', task: 'Service selector를 app=wbe(오타)로 바꾸세요.', kubectl: `kubectl patch service web -p '{"spec":{"selector":{"app":"wbe"}}}'`,
        body: 'Service는 Pod를 이름이 아니라 라벨로 찾습니다. 맞는 Pod가 없으면 EndpointSlice가 비고, ClusterIP로 가는 요청은 갈 곳이 없습니다. Pod는 모두 정상이라 이 장애는 Pod 상태만 봐서는 보이지 않습니다.',
        done: (st) => st.services[0].endpoints.length === 0 && st.services[0].selector.app !== 'web', solve: (st) => (st.services[0].selector.app === 'wbe' ? null : { type: 'setSelector', service: 'web', selector: { app: 'wbe' } }) },
      { title: 'selector 고치기', coach: 'selector', task: 'selector를 app=web으로 되돌리고 엔드포인트가 다시 채워지는 것을 보세요.',
        body: 'EndpointSlice 컨트롤러가 selector에 맞는 Pod를 다시 찾고, 모든 노드의 kube-proxy가 규칙을 갱신합니다.',
        done: (st) => st.services[0].selector.app === 'web' && epReady(st) === 3, solve: (st) => (st.services[0].selector.app === 'web' ? null : { type: 'setSelector', service: 'web', selector: { app: 'web' } }) },
    ],
  },
  {
    id: 'drain', track: '운영', real: [{ label: '노드 상세의 drain 미리보기', href: '#/r/core/v1/nodes' }], title: '노드 유지보수: cordon과 drain', level: '운영', minutes: 6, preset: {},
    summary: '새 Pod를 막는 cordon과 기존 Pod를 옮기는 drain의 차이.', concepts: ['cordon', 'drain', 'Eviction', 'PodDisruptionBudget'], refs: ['k8s-drain', 'k8s-pdb'],
    steps: [
      converge,
      { title: 'worker-1 cordon', coach: 'node-menu', task: 'worker-1 메뉴에서 "cordon"을 누르세요.', kubectl: 'kubectl cordon worker-1',
        body: 'cordon은 spec.unschedulable=true만 설정합니다. 이미 있는 Pod는 그대로 있고, 새 Pod만 이 노드를 피합니다.',
        done: (st) => !!st.nodes.find((n) => n.name === 'worker-1')?.unschedulable, solve: () => ({ type: 'cordon', node: 'worker-1', on: true }) },
      { title: 'drain으로 Pod 옮기기', coach: 'node-menu', task: 'worker-1을 drain하세요.', kubectl: 'kubectl drain worker-1 --ignore-daemonsets',
        body: 'drain은 cordon 후 Eviction API로 Pod를 하나씩 내보냅니다. PodDisruptionBudget이 있으면 허용 범위 안에서만 축출됩니다. ReplicaSet이 다른 노드에 대체 Pod를 만듭니다.',
        done: (st) => userDid(st, 'Drain') && allReady(st) && !depPods(st).some((p) => p.node === 'worker-1'), solve: (st) => (userDid(st, 'Drain') ? null : { type: 'drain', node: 'worker-1' }) },
      { title: '유지보수 끝 — uncordon', coach: 'node-menu', task: 'worker-1을 uncordon하세요.', kubectl: 'kubectl uncordon worker-1',
        body: 'uncordon해도 기존 Pod가 자동으로 돌아오지는 않습니다. 이후에 새로 만들어지는 Pod부터 다시 배치됩니다.',
        done: (st) => userDid(st, 'Drain') && !st.nodes.find((n) => n.name === 'worker-1')?.unschedulable, solve: () => ({ type: 'cordon', node: 'worker-1', on: false }) },
    ],
  },
  // ── 3차: scheduling constraints, PDB, HPA (cluster engine)
  {
    id: 'taints-affinity', track: '스케줄링', title: 'Taint·Toleration과 nodeSelector', level: '기초', minutes: 10, preset: {},
    summary: '노드가 Pod를 밀어내는 taint, 그것을 견디는 toleration, Pod가 노드를 고르는 selector를 직접 조합합니다.', concepts: ['Taint', 'Toleration', 'nodeSelector', 'NoExecute'], refs: ['k8s-taints', 'k8s-assign-pod', 'k8s-scheduler'],
    real: [{ label: '노드 상세 (taint·라벨)', href: '#/r/core/v1/nodes' }, { label: '진단 센터 (Pending 원인)', href: '#/diagnose' }],
    caveats: ['실제 노드 라벨은 클러스터마다 다릅니다(예: disktype은 관리자가 붙이는 사용자 라벨). zone 라벨 topology.kubernetes.io/zone은 클라우드·설치 도구가 붙이는 표준 라벨입니다.'],
    steps: [
      converge,
      { title: 'GPU 전용 노드로 표시하기', coach: 'taint', task: 'worker-3에 taint dedicated=gpu:NoSchedule을 거세요 (노드 카드의 "taint" 메뉴).', kubectl: 'kubectl taint nodes worker-3 dedicated=gpu:NoSchedule',
        body: 'Taint는 노드가 거는 "출입 제한"입니다. NoSchedule은 새 Pod만 막고 이미 실행 중인 Pod는 내보내지 않습니다 — worker-3의 기존 Pod가 그대로인지 확인하세요.',
        done: (st: SimState) => st.nodes.find((n) => n.name === 'worker-3')!.taints.some((t) => t.key === 'dedicated'), solve: () => ({ type: 'taint', node: 'worker-3', taint: { key: 'dedicated', value: 'gpu', effect: 'NoSchedule' }, on: true }) },
      { title: '늘려서 피해 가는 것 보기', coach: 'replicas', task: 'replicas를 5로 늘리세요. 새 Pod는 worker-3을 피합니다.', kubectl: 'kubectl scale deployment web --replicas=5',
        body: 'Scheduler의 TaintToleration 필터가 worker-3을 후보에서 뺍니다. Pending Pod가 아니라도 Pod를 클릭하면 노드별 판단(제외 이유)을 볼 수 있습니다.',
        done: (st: SimState) => { const at = st.log.find((e) => e.actor === 'user' && e.reason === 'Taint' && e.object === 'Node/worker-3')?.t ?? Infinity; return st.deployments[0].replicas >= 5 && allReady(st) && !depPods(st).some((p) => p.node === 'worker-3' && p.created > at); },
        solve: (st: SimState) => (st.deployments[0].replicas >= 5 ? null : { type: 'scale', deployment: 'web', replicas: 5 }) },
      { title: 'Toleration 추가', coach: 'template', task: 'Pod 템플릿에 toleration dedicated=gpu를 추가하세요 ("Pod 템플릿" 메뉴).',
        kubectl: `kubectl patch deployment web -p '{"spec":{"template":{"spec":{"tolerations":[{"key":"dedicated","operator":"Equal","value":"gpu","effect":"NoSchedule"}]}}}}'`,
        body: 'tolerations는 Pod 템플릿의 일부라서 바꾸면 새 ReplicaSet으로 롤아웃됩니다. 중요: toleration은 "들어갈 수 있다"는 허락일 뿐 그 노드로 "끌어당기지" 않습니다. GPU 노드에만 보내려면 nodeSelector/affinity가 함께 필요합니다.',
        done: (st: SimState) => st.deployments[0].tolerations.some((t) => t.key === 'dedicated') && allReady(st) && depPods(st).every((p) => p.tolerations.some((t) => t.key === 'dedicated')),
        solve: (st: SimState) => (st.deployments[0].tolerations.length ? null : { type: 'setTemplate', deployment: 'web', tolerations: [{ key: 'dedicated', operator: 'Equal', value: 'gpu', effect: 'NoSchedule' }] }) },
      { title: 'nodeSelector로 SSD 노드만 고르기', coach: 'template', task: 'Pod 템플릿의 nodeSelector를 disktype=ssd로 바꾸세요.', kubectl: `kubectl patch deployment web -p '{"spec":{"template":{"spec":{"nodeSelector":{"disktype":"ssd"}}}}}'`,
        body: 'nodeSelector는 Pod가 노드를 고르는 조건입니다(노드 라벨과 일치). 노드 카드에 표시된 라벨을 보세요 — ssd는 worker-1과 worker-3입니다. 롤링 업데이트가 끝나면 모든 Pod가 SSD 노드에만 있습니다.',
        done: (st: SimState) => allReady(st) && depPods(st).every((p) => p.nodeSelector.disktype === 'ssd' && st.nodes.find((n) => n.name === p.node)?.labels.disktype === 'ssd'),
        solve: (st: SimState) => (st.deployments[0].nodeSelector.disktype ? null : { type: 'setTemplate', deployment: 'web', nodeSelector: { disktype: 'ssd' } }) },
      { title: 'NoExecute로 내보내기', coach: 'taint', task: 'worker-1에 taint maintenance:NoExecute를 거세요.', kubectl: 'kubectl taint nodes worker-1 maintenance:NoExecute',
        body: 'NoExecute는 견디지 못하는 Pod를 즉시 내보냅니다(TaintManagerEviction). 남은 자리는 worker-3 하나뿐이라 일부 Pod가 Pending이 됩니다. Pending Pod를 눌러 FailedScheduling 메시지를 읽어 보세요 — 노드마다 다른 이유(taint, selector, CPU)가 한 문장에 합쳐져 있습니다.',
        done: (st: SimState) => { const at = st.log.find((e) => e.actor === 'user' && e.reason === 'Taint' && e.object === 'Node/worker-1')?.t; return at !== undefined && st.log.some((e) => e.reason === 'FailedScheduling' && e.t >= at && e.message.includes('affinity')); },
        solve: (st: SimState) => (st.nodes.find((n) => n.name === 'worker-1')!.taints.some((t) => t.key === 'maintenance') ? null : { type: 'taint', node: 'worker-1', taint: { key: 'maintenance', effect: 'NoExecute' }, on: true }) },
      { title: '정비 끝 — taint 제거', coach: 'taint', task: 'worker-1의 maintenance taint를 지우고 모든 Pod가 Ready가 되는지 보세요.', kubectl: 'kubectl taint nodes worker-1 maintenance:NoExecute-',
        body: 'taint 이름 끝의 "-"가 제거입니다. 스케줄러는 Pending Pod를 계속 재시도하므로 자리가 생기면 바로 배치합니다.',
        done: (st: SimState) => !st.nodes.find((n) => n.name === 'worker-1')!.taints.some((t) => t.key === 'maintenance') && allReady(st),
        solve: (st: SimState) => (st.nodes.find((n) => n.name === 'worker-1')!.taints.some((t) => t.key === 'maintenance') ? { type: 'taint', node: 'worker-1', taint: { key: 'maintenance', effect: 'NoExecute' }, on: false } : null) },
    ],
  },
  {
    id: 'pdb', track: '운영', title: 'PodDisruptionBudget과 안전한 유지보수', level: '운영', minutes: 9, preset: {},
    summary: 'drain이 PDB에 막혀 한 번에 하나씩 진행되는 모습과, PDB로는 막을 수 없는 장애를 비교합니다.', concepts: ['PDB', 'Eviction API', 'disruptionsAllowed', '자발적/비자발적 중단'], refs: ['k8s-pdb', 'k8s-drain', 'k8s-eviction-api'],
    real: [{ label: 'PodDisruptionBudget 목록', href: '#/r/policy/v1/poddisruptionbudgets' }, { label: '노드 상세의 drain 미리보기', href: '#/r/core/v1/nodes' }],
    caveats: ['kubectl delete pod 같은 직접 삭제는 Eviction API를 거치지 않으므로 PDB를 무시합니다.'],
    steps: [
      converge,
      { title: 'PDB 만들기', coach: 'pdb', task: 'PDB minAvailable=2를 만드세요.', kubectl: 'kubectl create pdb web --selector=app=web --min-available=2',
        body: 'PDB는 "자발적 중단(drain, 업그레이드) 중에도 Ready Pod를 최소 2개 유지하라"는 약속입니다. 지금 Ready가 3이므로 disruptionsAllowed는 1입니다.',
        done: (st: SimState) => st.pdb?.minAvailable === 2, solve: () => ({ type: 'createPDB', minAvailable: 2 }) },
      { title: '두 노드를 한꺼번에 drain', coach: 'drain', task: 'worker-1과 worker-2를 연달아 drain 하세요.', kubectl: 'kubectl drain worker-1 --ignore-daemonsets & kubectl drain worker-2 --ignore-daemonsets',
        body: '첫 Eviction은 허용되지만(disruptionsAllowed 1 → 0) 두 번째는 API Server가 429로 거부합니다. kubectl drain은 포기하지 않고 재시도합니다.',
        done: (st: SimState) => st.log.some((e) => e.reason === 'EvictionBlocked'), solve: (st: SimState) => ({ type: 'drain', node: st.draining.includes('worker-1') || st.log.some((e) => e.reason === 'Drain' && e.object === 'Node/worker-1') ? 'worker-2' : 'worker-1' }) },
      { title: '차례대로 끝나는 것 보기', coach: 'play', task: '재생하세요. 대체 Pod가 Ready가 되어야 다음 축출이 허용됩니다.',
        body: '대체 Pod가 Ready가 되면 healthy가 다시 3 → disruptionsAllowed 1이 되어 막혔던 Eviction이 성공합니다. 서비스 엔드포인트가 2 아래로 내려가지 않는 것을 확인하세요.',
        done: (st: SimState) => !st.draining.length && allReady(st) && !depPods(st).some((p) => p.node === 'worker-1' || p.node === 'worker-2'), solve: () => null },
      { title: '너무 엄격한 PDB', coach: 'pdb', task: 'PDB를 minAvailable=3으로 바꾸고 worker-3을 drain 하세요.',
        body: 'minAvailable이 replicas와 같으면 disruptionsAllowed가 항상 0이라 drain이 영원히 끝나지 않습니다. 실제 클러스터 업그레이드가 멈추는 흔한 원인입니다. (replicas를 늘리거나 maxUnavailable을 쓰는 것이 해결책)',
        done: (st: SimState) => st.pdb?.minAvailable === 3 && st.draining.includes('worker-3') && st.log.some((e) => e.reason === 'EvictionBlocked' && e.node === 'worker-3'),
        solve: (st: SimState) => (st.pdb?.minAvailable !== 3 ? { type: 'createPDB', minAvailable: 3 } : st.draining.includes('worker-3') ? null : { type: 'drain', node: 'worker-3' }) },
      { title: '노드 장애는 PDB가 막지 못한다', coach: 'node-menu', task: 'worker-3에 "장애 발생"을 누르고 재생하세요.',
        body: '전원 장애 같은 비자발적 중단은 Eviction API를 거치지 않습니다. 일정 시간 후 TaintManagerEviction이 PDB와 상관없이 Pod를 축출합니다. (다른 노드가 모두 cordon 상태라 새 Pod는 Pending — 실제였다면 uncordon이 필요합니다.)',
        done: (st: SimState) => st.log.some((e) => e.reason === 'TaintManagerEviction'), solve: (st: SimState) => (st.nodes.find((n) => n.name === 'worker-3')!.ready ? { type: 'nodeDown', node: 'worker-3' } : null) },
    ],
  },
  {
    id: 'hpa', track: '운영', title: 'HPA: 부하에 따라 늘고 줄기', level: '기초', minutes: 8, preset: { replicas: 2, load: 150 },
    summary: '트래픽을 올리고 내리며 HPA 계산식, 최대치 제한, 축소 안정화 창을 그래프로 봅니다.', concepts: ['HPA', 'metrics-server', 'requests 기준 사용률', 'stabilization window'], refs: ['k8s-hpa', 'k8s-metrics', 'k8s-resources'],
    real: [{ label: 'HPA 목록', href: '#/r/autoscaling/v2/horizontalpodautoscalers' }, { label: '리소스 사용량 (Metrics API)', href: '#/usage' }],
    caveats: ['사용률은 requests 대비 비율입니다. requests가 없는 컨테이너가 있으면 CPU 기준 HPA는 동작하지 않습니다.', 'Metrics API(metrics-server 등)가 없으면 HPA는 아무것도 하지 않습니다 — KAC 개요의 Metrics 점검으로 확인하세요.'],
    steps: [
      converge,
      { title: 'HPA 만들기', coach: 'hpa', task: 'HPA(min 2, max 8, CPU 목표 50%)를 만드세요.', kubectl: 'kubectl autoscale deployment web --cpu-percent=50 --min=2 --max=8',
        body: 'HPA 컨트롤러는 Controller Manager 안에서 주기적으로 Metrics API를 읽어 Deployment의 scale 서브리소스(spec.replicas)를 바꿉니다. 지금 사용률은 목표보다 낮지만 min이 2라 줄지 않습니다.',
        done: (st: SimState) => !!st.hpa, solve: () => ({ type: 'createHPA', min: 2, max: 8, target: 50 }) },
      { title: '트래픽 올리기', coach: 'load', task: '트래픽을 1200 req/s로 올리세요.',
        body: '원하는 수 = ceil(현재 replicas × 현재 사용률 / 목표). 패널의 계산식에 실제 숫자가 들어가는 것을 보세요. 늘어난 Pod가 Ready가 되면 평균 사용률이 목표 근처로 내려옵니다.',
        done: (st: SimState) => st.deployments[0].replicas >= 4 && allReady(st) && st.log.some((e) => e.reason === 'SuccessfulRescale'), solve: (st: SimState) => (st.load >= 1200 ? null : { type: 'setLoad', load: 1200 }) },
      { title: '최대치에 막히기', coach: 'load', task: '트래픽을 4000 req/s로 올리세요.',
        body: '계산은 16개가 필요하다고 하지만 max=8에서 멈춥니다(ScalingLimited: TooManyReplicas). 사용률이 목표를 계속 넘는다면 max를 올리거나 노드 용량을 늘려야 합니다.',
        done: (st: SimState) => st.deployments[0].replicas === 8 && !!st.hpa?.limited, solve: (st: SimState) => (st.load >= 4000 ? null : { type: 'setLoad', load: 4000 }) },
      { title: '트래픽 줄이기와 안정화 창', coach: 'load', task: '트래픽을 100 req/s로 내리고 바로 줄지 않는 것을 확인하세요.',
        body: '축소는 최근 안정화 창(실제 기본 300초, 여기서는 10틱) 동안의 가장 높은 추천값을 따릅니다. 트래픽이 잠깐 줄었다 다시 오를 때 Pod를 껐다 켰다(flapping) 하지 않기 위해서입니다.',
        done: (st: SimState) => st.deployments[0].replicas === 2 && st.log.some((e) => e.reason === 'SuccessfulRescale' && e.message.includes('below target')), solve: (st: SimState) => (st.load <= 100 ? null : { type: 'setLoad', load: 100 }) },
    ],
  },
  // ── 3차: NetworkPolicy lab (real evaluator)
  {
    id: 'netpol', engine: 'netpol', track: '네트워크', title: 'NetworkPolicy: 허용과 차단 설계하기', level: '기초', minutes: 12, preset: {},
    summary: '3계층 쇼핑 앱에 정책을 하나씩 적용하며 Ingress·Egress, 네임스페이스 선택, DNS 허용, AND/OR 실수를 익힙니다.', concepts: ['podSelector', 'Ingress/Egress', 'namespaceSelector', 'DNS 53'], refs: ['k8s-netpol', 'k8s-dns', 'k8s-network-plugins'],
    real: [{ label: '네트워크 3계층 · 정책 연결 행렬', href: '#/network' }, { label: '토폴로지 · 트래픽 따라가기', href: '#/topology' }, { label: 'NetworkPolicy 목록', href: '#/r/networking.k8s.io/v1/networkpolicies' }],
    caveats: ['판정은 KAC가 실제 클러스터에 쓰는 것과 같은 평가 코드(NetworkPolicy 스펙 의미)로 계산합니다. 실제로 막히는지는 CNI가 NetworkPolicy를 지원해야 합니다(예: Flannel 단독은 미지원).'],
    steps: [
      { title: '정책이 없으면 모두 통한다', coach: 'flow', task: '연결 중 하나(예: frontend → db)를 클릭해 판정 이유를 읽어 보세요.',
        body: 'NetworkPolicy가 하나도 없으면 모든 Pod는 격리되지 않은 상태라 서로 통신할 수 있습니다. frontend가 db에 바로 접근할 수 있는 것은 보안상 문제입니다.',
        done: (_st: NetpolLab, ui: UiCtx) => !!ui.selected, solve: () => ({ select: 'fe-db' }) },
      { title: '들어오는 트래픽 기본 차단', coach: 'lib:deny-ingress', task: '"기본 차단: 들어오는 트래픽"을 적용하세요.',
        body: 'shop의 모든 Pod가 Ingress 격리됩니다. DNS(kube-system)와 prometheus → backend도 확인해 보세요. 정책은 그 정책이 있는 네임스페이스의 Pod만 선택합니다.',
        done: (st: NetpolLab) => hasPolicy(st, 'default-deny-ingress') && !flowAllowed(st, 'fe-be'), solve: () => ({ type: 'apply', policy: lib('deny-ingress') }) },
      { title: '필요한 길만 열기', coach: 'lib:fe-to-be', task: 'frontend → backend, backend → db를 허용하세요. frontend → db는 계속 막혀야 합니다.',
        body: '정책은 합쳐집니다(OR). 어떤 정책이든 하나라도 허용하면 통과합니다. "거부" 규칙은 없고, 격리 + 허용 목록으로 표현합니다.',
        done: (st: NetpolLab) => flowAllowed(st, 'fe-be') && flowAllowed(st, 'be-db') && !flowAllowed(st, 'fe-db'),
        solve: (st: NetpolLab) => ({ type: 'apply', policy: lib(hasPolicy(st, 'allow-frontend-to-backend') ? 'be-to-db' : 'fe-to-be') }) },
      { title: '나가는 트래픽도 차단 — DNS가 깨진다', coach: 'lib:deny-egress', task: '"기본 차단: 나가는 트래픽"을 적용하고 DNS 연결을 보세요.',
        body: 'Egress가 격리되면 허용한 곳으로만 나갈 수 있습니다. 서비스 이름을 IP로 바꾸는 DNS 질의(UDP 53)도 막혀, 앱은 "연결 실패"가 아니라 "이름을 찾을 수 없음" 오류를 냅니다. 가장 흔한 NetworkPolicy 장애입니다.',
        done: (st: NetpolLab) => hasPolicy(st, 'default-deny-egress') && !flowAllowed(st, 'fe-dns'), solve: () => ({ type: 'apply', policy: lib('deny-egress') }) },
      { title: 'DNS와 내부 통신 다시 열기', coach: 'lib:allow-dns', task: 'DNS 허용과 "네임스페이스 내부로 나가기 허용"을 적용해 원래 통신을 되살리세요.',
        body: '통신이 되려면 보내는 쪽 Egress와 받는 쪽 Ingress가 모두 허용해야 합니다. 연결을 눌러 두 판정이 어떻게 합쳐지는지 확인하세요.',
        done: (st: NetpolLab) => ['fe-dns', 'be-dns', 'fe-be', 'be-db'].every((f) => flowAllowed(st, f)) && !flowAllowed(st, 'fe-db'),
        solve: (st: NetpolLab) => ({ type: 'apply', policy: lib(hasPolicy(st, 'allow-dns-egress') ? 'egress-in-ns' : 'allow-dns') }) },
      { title: '다른 네임스페이스 허용', coach: 'lib:mon-to-be', task: 'monitoring의 prometheus가 backend 메트릭을 수집할 수 있게 하세요.',
        body: 'namespaceSelector는 네임스페이스의 라벨로 고릅니다. kubernetes.io/metadata.name 라벨은 모든 네임스페이스에 자동으로 붙어 있어 이름으로 고를 때 씁니다.',
        done: (st: NetpolLab) => flowAllowed(st, 'mon-be'), solve: () => ({ type: 'apply', policy: lib('mon-to-be') }) },
      { title: 'AND와 OR — 대시 하나의 차이', coach: 'lib:or-trap', task: '"실수 예시: OR가 되어 버린 규칙"을 적용해 frontend → db가 열리는 것을 보고, 다시 삭제하세요.',
        body: 'from 아래 "- namespaceSelector: …"와 "- podSelector: {}"가 별도 항목이면 둘 중 하나만 맞아도 허용(OR)입니다. 같은 항목 안에 함께 쓰면 둘 다 맞아야 합니다(AND). YAML 들여쓰기 한 칸이 보안 구멍이 됩니다.',
        done: (st: NetpolLab) => st.log.some((l) => l.text.includes('db-allow-or-mistake.yaml')) && !hasPolicy(st, 'db-allow-or-mistake') && !flowAllowed(st, 'fe-db'),
        solve: (st: NetpolLab) => (hasPolicy(st, 'db-allow-or-mistake') ? { type: 'delete', namespace: 'shop', name: 'db-allow-or-mistake' } : { type: 'apply', policy: lib('or-trap') }) },
    ],
  },
  // ── 3차: RBAC lab
  {
    id: 'rbac', engine: 'rbac', track: '보안', title: 'RBAC: 누가 무엇을 할 수 있나', level: '기초', minutes: 10, preset: {},
    summary: 'ServiceAccount와 사용자 그룹에 Role/ClusterRole을 연결하며 최소 권한, 네임스페이스 범위, 위험한 바인딩을 익힙니다.', concepts: ['Role', 'RoleBinding', 'ClusterRole', 'ServiceAccount'], refs: ['k8s-rbac', 'k8s-sa', 'k8s-access-review'],
    real: [{ label: '권한 조회 · RBAC 관계도', href: '#/access' }, { label: 'RBAC 바인딩 목록', href: '#/r/rbac.authorization.k8s.io/v1/rolebindings' }],
    caveats: ['판정은 RBAC 규칙만으로 계산한 파생값입니다. 실제 API Server는 Node·Webhook 인가기도 함께 쓸 수 있으므로, 실클러스터에서는 KAC 권한 조회의 AccessReview(실제 API 응답)가 최종 기준입니다.'],
    steps: [
      { title: '기본은 모두 거부', coach: 'probe', task: '요청 하나를 클릭해 왜 거부되는지 읽어 보세요.',
        body: 'RBAC는 허용 규칙만 있고 거부 규칙이 없습니다. 아무 바인딩도 없으면 모든 요청이 거부됩니다(ServiceAccount도 예외 없음).',
        done: (_st: RbacLab, ui: UiCtx) => !!ui.selected, solve: () => ({ select: 'ci-get-pods' }) },
      { title: 'Role과 RoleBinding', coach: 'lib:role-pod-reader', task: 'Role pod-reader와 RoleBinding ci-bot → pod-reader를 적용하세요.', kubectl: 'kubectl auth can-i list pods -n dev --as=system:serviceaccount:dev:ci-bot',
        body: 'Role(무엇을) + RoleBinding(누구에게) = 권한. dev에서만 유효하므로 prod의 같은 요청은 여전히 거부됩니다.',
        done: (st: RbacLab) => probeResult(st, 'ci-get-pods').allowed && !probeResult(st, 'ci-get-pods-prod').allowed,
        solve: (st: RbacLab) => ({ type: 'apply', obj: rlib(st.roles.some((r) => r.metadata.name === 'pod-reader') ? 'rb-ci-pod-reader' : 'role-pod-reader') }) },
      { title: '서브리소스는 따로', coach: 'probe', task: '"pods/log 읽기" 요청을 클릭해 보세요. pods 권한이 있어도 거부됩니다.',
        body: '로그(pods/log), exec(pods/exec), scale(deployments/scale)은 별도 서브리소스입니다. resources에 "pods/log"를 따로 적어야 합니다.',
        done: (st: RbacLab, ui: UiCtx) => ui.selected === 'ci-logs' && probeResult(st, 'ci-get-pods').allowed, solve: () => ({ select: 'ci-logs' }) },
      { title: '최소 권한 배포 역할', coach: 'lib:role-deployer', task: 'deployer Role과 바인딩을 적용하세요. patch는 되고 delete는 안 되어야 합니다.',
        body: '배포 파이프라인에 필요한 동사만 줍니다. 권한은 바인딩마다 더해질 뿐이라, 나중에 "빼기"로 막을 수 없습니다. 처음부터 좁게 주세요.',
        done: (st: RbacLab) => probeResult(st, 'ci-update-deploy').allowed && !probeResult(st, 'ci-delete-deploy').allowed,
        solve: (st: RbacLab) => ({ type: 'apply', obj: rlib(st.roles.some((r) => r.metadata.name === 'deployer') ? 'rb-ci-deployer' : 'role-deployer') }) },
      { title: 'ClusterRole을 네임스페이스에서 재사용', coach: 'lib:rb-team-view', task: 'dev-team 그룹에 ClusterRole view를 RoleBinding으로 연결하세요.',
        body: 'ClusterRole + RoleBinding = 그 네임스페이스에서만 유효. alice는 dev의 Deployment를 볼 수 있지만, Node(클러스터 범위)는 여전히 볼 수 없습니다.',
        done: (st: RbacLab) => probeResult(st, 'alice-list-deploy').allowed && !probeResult(st, 'alice-nodes').allowed, solve: () => ({ type: 'apply', obj: rlib('rb-team-view') }) },
      { title: '클러스터 범위 권한', coach: 'lib:cr-node-reader', task: 'ClusterRole node-reader와 ClusterRoleBinding을 적용해 alice가 Node 목록을 보게 하세요.',
        body: 'Node, PersistentVolume, Namespace 같은 클러스터 범위 리소스는 ClusterRoleBinding으로만 줄 수 있습니다.',
        done: (st: RbacLab) => probeResult(st, 'alice-nodes').allowed,
        solve: (st: RbacLab) => ({ type: 'apply', obj: rlib(st.clusterroles.some((r) => r.metadata.name === 'node-reader') ? 'crb-team-nodes' : 'cr-node-reader') }) },
      { title: '위험한 바인딩 체험하고 되돌리기', coach: 'lib:crb-ci-admin', task: 'ci-bot에 cluster-admin을 붙여 Secret까지 열리는 것을 보고, 바로 삭제하세요.',
        body: 'cluster-admin 하나로 앞에서 설계한 최소 권한이 모두 무의미해집니다. 실제 클러스터에서는 KAC가 RBAC 변경을 "영향 큰 작업"으로 보고 이름 확인을 요구합니다.',
        done: (st: RbacLab) => st.log.some((l) => l.text.includes('ci-bot-cluster-admin')) && !st.clusterrolebindings.some((b) => b.metadata.name === 'ci-bot-cluster-admin') && !probeResult(st, 'ci-secrets').allowed,
        solve: (st: RbacLab) => (st.clusterrolebindings.some((b) => b.metadata.name === 'ci-bot-cluster-admin') ? { type: 'delete', kind: 'ClusterRoleBinding', name: 'ci-bot-cluster-admin' } : { type: 'apply', obj: rlib('crb-ci-admin') }) },
    ],
  },
  // ── 3차: Storage lab
  {
    id: 'storage', engine: 'storage', track: '스토리지', title: 'PV·PVC·StorageClass와 데이터 지속성', level: '기초', minutes: 12, preset: {},
    summary: '정적 PV 바인딩, 동적 프로비저닝, WaitForFirstConsumer, Pod가 바뀌어도 남는 데이터, 회수 정책과 PVC 보호를 실습합니다.', concepts: ['PV', 'PVC', 'StorageClass', 'volumeBindingMode', 'reclaimPolicy'], refs: ['k8s-pv', 'k8s-storageclass', 'k8s-csi'],
    real: [{ label: 'PVC 목록 (바인딩 설명)', href: '#/r/core/v1/persistentvolumeclaims' }, { label: 'StorageClass 목록', href: '#/r/storage.k8s.io/v1/storageclasses' }, { label: '진단 센터 (PVC Pending)', href: '#/diagnose' }],
    caveats: ['프로비저너 이름(csi.example.com)은 예시입니다. 실제 클러스터의 StorageClass와 기본값은 KAC 개요의 StorageClass 점검에서 확인하세요.'],
    steps: [
      { title: '관리자가 만든 정적 PV', coach: 'lib:pv-manual', task: '"정적 PV 5Gi" 를 만드세요.',
        body: 'PV는 클러스터 범위의 실제 저장 공간입니다. storageClassName: "" 인 PV는 동적 프로비저닝과 무관하게 관리자가 미리 준비한 것입니다.',
        done: (st: StorageState) => st.pvs.some((v) => v.name === 'pv-manual-5gi'), solve: () => ({ type: 'createPV', name: 'pv-manual-5gi', capacity: 5, accessModes: ['ReadWriteOnce'], storageClassName: '', reclaimPolicy: 'Retain' }) },
      { title: 'PVC가 PV를 찾아 바인딩', coach: 'lib:claim-manual', task: '"PVC 3Gi (클래스 \\"\\")"를 만드세요.',
        body: 'PV 컨트롤러는 클래스·접근 모드가 맞고 용량이 요청 이상인 PV 중 가장 작은 것을 1:1로 묶습니다. 3Gi를 요청했지만 5Gi PV 전체가 이 PVC 몫이 됩니다.',
        done: (st: StorageState) => pvcOf(st, 'claim-manual')?.volume === 'pv-manual-5gi', solve: () => ({ type: 'createPVC', name: 'claim-manual', request: 3, storageClassName: '' }) },
      { title: '동적 프로비저닝', coach: 'lib:data-fast', task: '"PVC 2Gi (클래스 생략)"을 만드세요.',
        body: 'storageClassName을 생략하면 기본 StorageClass(fast)가 채워집니다. 맞는 PV가 없으니 CSI 프로비저너가 이 PVC 전용 PV를 만들어 바로 바인딩합니다(Immediate).',
        done: (st: StorageState) => !!pvOf(st, 'data-fast')?.dynamic, solve: () => ({ type: 'createPVC', name: 'data-fast', request: 2 }) },
      { title: '첫 사용자를 기다리는 PVC', coach: 'lib:data-local', task: '"PVC 1Gi (local-wffc)"를 만들고 Pending으로 남는 것을 확인하세요.',
        body: 'WaitForFirstConsumer는 Pod가 어느 노드로 갈지 정해질 때까지 볼륨 생성을 미룹니다. 노드에 묶인 디스크나 zone이 있는 스토리지에서 "볼륨은 zone-a, Pod는 zone-b" 같은 불일치를 막습니다. 이 Pending은 정상입니다.',
        done: (st: StorageState) => pvcOf(st, 'data-local')?.phase === 'Pending' && st.log.some((e) => e.reason === 'WaitForFirstConsumer'), solve: (st: StorageState) => (pvcOf(st, 'data-local') ? null : { type: 'createPVC', name: 'data-local', request: 1, storageClassName: 'local-wffc' }) },
      { title: 'Pod를 만들면 그 노드에 볼륨 생성', coach: 'lib:pod-app', task: '"Pod app (data-local 사용)"을 만드세요.',
        body: 'Scheduler가 먼저 노드를 고르고 PVC에 selected-node를 표시 → 프로비저너가 그 노드에 볼륨을 만들고 → Pod가 그 노드에 배치됩니다. PV의 노드와 Pod의 노드가 같은지 보세요.',
        done: (st: StorageState) => { const p = st.pods.find((x) => x.name === 'app' && x.status === 'Running'); const v = pvOf(st, 'data-local'); return !!p && !!v && v.node === p.node; },
        solve: (st: StorageState) => (st.pods.some((p) => p.name === 'app') ? null : { type: 'createPod', name: 'app', pvc: 'data-local' }) },
      { title: 'Pod가 바뀌어도 데이터는 남는다', coach: 'write', task: 'app에 데이터를 쓰고 → Pod를 삭제하고 → 같은 PVC로 다시 만드세요.',
        body: '컨테이너 파일시스템은 Pod와 함께 사라지지만, PV에 쓴 데이터는 PVC가 살아 있는 한 남습니다. 새 Pod가 시작할 때 "기존 데이터 N줄"을 확인하세요.',
        done: (st: StorageState) => { const del = st.log.find((e) => e.actor === 'user' && e.reason === 'Delete' && e.object === 'Pod/app'); const p = st.pods.find((x) => x.name === 'app' && x.status === 'Running'); return !!del && !!p && p.created > del.t && (pvOf(st, 'data-local')?.data.length ?? 0) > 0; },
        solve: (st: StorageState) => {
          const del = st.log.some((e) => e.actor === 'user' && e.reason === 'Delete' && e.object === 'Pod/app'); const app = st.pods.find((x) => x.name === 'app');
          if (!del) return (pvOf(st, 'data-local')?.data.length ?? 0) === 0 ? (app?.status === 'Running' ? { type: 'write', pod: 'app', text: '주문 #1001 저장' } : null) : { type: 'deletePod', name: 'app' };
          return app ? null : { type: 'createPod', name: 'app', pvc: 'data-local' };
        } },
      { title: '회수 정책: Delete', coach: 'pvc-delete', task: 'PVC data-fast를 삭제하세요. 동적으로 만든 PV도 함께 사라집니다.', kubectl: 'kubectl delete pvc data-fast',
        body: 'reclaimPolicy: Delete(동적 프로비저닝 기본값)면 PVC를 지우는 순간 PV와 실제 디스크도 지워집니다. 중요한 데이터는 Retain 클래스(archive)를 쓰거나 백업이 필요합니다. 반면 정적 PV(Retain)는 Released로 남습니다.',
        done: (st: StorageState) => !pvcOf(st, 'data-fast') && st.log.some((e) => e.reason === 'VolumeDeleted'), solve: (st: StorageState) => (pvcOf(st, 'data-fast') ? { type: 'deletePVC', name: 'data-fast' } : null) },
      { title: '사용 중인 PVC는 바로 지워지지 않는다', coach: 'pvc-delete', task: 'app이 쓰고 있는 data-local PVC를 삭제해 보고, 이어서 Pod를 삭제하세요.',
        body: 'kubernetes.io/pvc-protection finalizer 때문에 Pod가 쓰는 동안 PVC는 Terminating으로 남습니다. Pod가 사라진 뒤에야 PVC와 PV가 정리됩니다 — 실수로 쓰는 중인 디스크를 지우는 것을 막는 장치입니다.',
        done: (st: StorageState) => st.log.some((e) => e.reason === 'PVCProtection') && !pvcOf(st, 'data-local'),
        solve: (st: StorageState) => { const c = pvcOf(st, 'data-local'); if (!c) return null; if (!c.deleting) return { type: 'deletePVC', name: 'data-local' }; return st.pods.some((p) => p.name === 'app' && p.status !== 'Terminating') ? { type: 'deletePod', name: 'app' } : null; } },
    ],
  },
];

const lib = (id: string) => structuredClone(POLICY_LIBRARY.find((p) => p.id === id)!.policy);
const rlib = (id: string) => structuredClone(RBAC_LIBRARY.find((p) => p.id === id)!.obj);

/** Where a real finding or resource kind can be practised safely in the sandbox. */
const RULE_LESSON: Record<string, string> = { 'netpol-deny': 'netpol', 'pvc-pending': 'storage', 'pvc-sc-missing': 'storage', 'pvc-no-default': 'storage', 'pvc-wffc': 'storage', 'pod-unschedulable': 'scheduling', 'image-pull': 'rolling-update', 'rollout-stuck': 'rolling-update', crashloop: 'self-healing', 'service-selector': 'service', 'service-notready': 'service', 'node-notready': 'node-failure', 'node-cordoned': 'drain', 'replicas-unmet': 'scheduling' };
const KIND_LESSON: Record<string, string[]> = { Deployment: ['rolling-update', 'self-healing'], ReplicaSet: ['self-healing'], Pod: ['self-healing', 'scheduling'], Service: ['service'], EndpointSlice: ['service'], Node: ['node-failure', 'taints-affinity', 'drain', 'scheduling'], PodDisruptionBudget: ['pdb', 'drain'], HorizontalPodAutoscaler: ['hpa'], NetworkPolicy: ['netpol'], PersistentVolumeClaim: ['storage'], PersistentVolume: ['storage'], StorageClass: ['storage'], Role: ['rbac'], ClusterRole: ['rbac'], RoleBinding: ['rbac'], ClusterRoleBinding: ['rbac'], ServiceAccount: ['rbac'] };
/** `text` (finding summary/evidence) refines the pick, e.g. a taint/selector FailedScheduling → the taints lesson. */
export const lessonForRule = (rule: string, text = '') => LESSONS.find((l) => l.id === (rule === 'pod-unschedulable' && /taint|affinity|selector/.test(text) ? 'taints-affinity' : RULE_LESSON[rule])) ?? null;
export const lessonsForKind = (kind: string) => (KIND_LESSON[kind] ?? []).map((id) => LESSONS.find((l) => l.id === id)!).filter(Boolean);

// ── 이해 확인: 레슨을 끝낸 뒤 "왜"를 묻는 문제. 정답 근거는 레슨 본문과 refs의 공식 문서.
export type Quiz = { q: string; options: string[]; answer: number; why: string };
export const QUIZ: Record<string, Quiz[]> = {
  'self-healing': [
    { q: 'Deployment(replicas: 3)의 Pod 하나를 kubectl delete로 지웠습니다. 새 Pod를 만드는 것은?', options: ['kubelet', 'ReplicaSet 컨트롤러', 'Scheduler', 'API Server'], answer: 1, why: 'ReplicaSet 컨트롤러가 실제 Pod 수(2)와 원하는 수(3)의 차이를 보고 Pod 객체를 만듭니다. Scheduler는 노드를 고르고, kubelet은 컨테이너를 실행할 뿐입니다.' },
    { q: 'API Server가 직접 하는 일은?', options: ['Pod를 노드에 배치한다', '요청을 검증하고 etcd에 저장한 뒤 watch로 알린다', '컨테이너 이미지를 내려받는다', 'replicas를 맞춘다'], answer: 1, why: 'API Server는 인증·인가·admission을 거쳐 객체를 저장하고 변경을 watch로 전달합니다. 실제 동작은 각 컨트롤러와 kubelet이 합니다.' },
  ],
  scheduling: [
    { q: '"0/4 nodes are available: 1 node(s) had untolerated taint …, 3 Insufficient cpu." 에서 Insufficient cpu의 기준은?', options: ['노드의 실제 CPU 사용량', 'Pod들의 CPU requests 합', 'CPU limits 합', 'metrics-server 값'], answer: 1, why: 'Scheduler는 실제 사용량이 아니라 노드 allocatable과 이미 배치된 Pod의 requests 합으로 판단합니다(NodeResourcesFit).' },
    { q: 'Pending Pod를 해결하는 방법이 아닌 것은?', options: ['노드 추가', 'requests 줄이기', 'Pod 재시작', '다른 Pod를 줄여 자리 만들기'], answer: 2, why: '자리가 없으면 Pod를 다시 만들어도 같은 이유로 Pending입니다. 용량이나 요구량을 바꿔야 합니다.' },
  ],
  'rolling-update': [
    { q: 'replicas 4, maxSurge 25%, maxUnavailable 25%일 때 롤링 업데이트 중 Pod 수의 최대와 Ready 최소는?', options: ['5개 / 3개', '4개 / 4개', '8개 / 2개', '5개 / 4개'], answer: 0, why: 'maxSurge는 올림(25%×4=1) → 최대 5개, maxUnavailable은 내림(1) → Ready 최소 3개입니다.' },
    { q: 'kubectl rollout undo가 실제로 하는 일은?', options: ['이전 Pod를 되살린다', '이전 리비전의 Pod 템플릿을 Deployment에 다시 쓴다', 'etcd를 이전 시점으로 복원한다', '새 ReplicaSet을 지운다'], answer: 1, why: 'undo는 이전 ReplicaSet의 템플릿으로 spec.template을 바꾸는 것이고, 그 결과 다시 롤링 업데이트가 일어납니다.' },
  ],
  'node-failure': [
    { q: '노드가 NotReady가 된 직후 그 노드의 Pod는?', options: ['즉시 다른 노드로 옮겨진다', 'toleration 시간(기본 300초)이 지난 뒤 축출된다', '영원히 그대로 있다', 'kubelet이 다른 노드로 보낸다'], answer: 1, why: '모든 Pod에는 not-ready/unreachable NoExecute toleration(tolerationSeconds 300)이 기본으로 붙어, 그 시간이 지나야 축출됩니다.' },
    { q: 'NotReady 판단의 근거는?', options: ['Pod 로그', 'kubelet의 Lease 갱신이 끊김', 'Service 응답', 'metrics-server'], answer: 1, why: 'kubelet은 kube-node-lease의 Lease를 주기적으로 갱신합니다. node-monitor-grace-period 동안 갱신이 없으면 노드 컨트롤러가 상태를 Unknown/NotReady로 바꿉니다.' },
  ],
  service: [
    { q: 'Service selector가 어떤 Pod와도 맞지 않으면?', options: ['Service 생성이 거부된다', 'EndpointSlice가 비어 요청이 갈 곳이 없다', 'kube-proxy가 오류를 낸다', '모든 Pod로 보낸다'], answer: 1, why: 'Service 객체는 만들어지지만 EndpointSlice 컨트롤러가 넣을 엔드포인트가 없습니다. 오타가 흔한 원인입니다.' },
    { q: 'Readiness가 실패한 Pod는?', options: ['재시작된다', 'EndpointSlice에서 ready=false가 되어 트래픽을 받지 않는다', '삭제된다', '다른 노드로 옮겨진다'], answer: 1, why: '재시작은 liveness의 역할입니다. readiness 실패는 트래픽 대상에서만 빠집니다.' },
  ],
  drain: [
    { q: 'cordon과 drain의 차이는?', options: ['같다', 'cordon은 새 배치만 막고, drain은 cordon 후 Pod를 Eviction으로 내보낸다', 'drain은 노드를 삭제한다', 'cordon은 Pod를 지운다'], answer: 1, why: 'cordon = spec.unschedulable=true. drain = cordon + Pod마다 Eviction API 호출(PDB 존중).' },
    { q: 'drain할 때 DaemonSet Pod는?', options: ['다른 노드로 옮겨진다', '--ignore-daemonsets로 건너뛴다(어차피 노드마다 하나)', '삭제 후 재생성되지 않는다', 'PDB로 보호된다'], answer: 1, why: 'DaemonSet 컨트롤러는 unschedulable taint를 견디므로 내보내도 같은 노드에 다시 생깁니다. 그래서 건너뜁니다.' },
  ],
  'taints-affinity': [
    { q: 'Pod에 toleration dedicated=gpu만 추가했습니다. 이 Pod는?', options: ['반드시 GPU 노드로 간다', 'GPU 노드에 들어갈 수 있게 될 뿐, 다른 노드로도 갈 수 있다', 'GPU 노드에만 못 간다', '모든 taint를 무시한다'], answer: 1, why: 'toleration은 허락이지 끌어당김이 아닙니다. 특정 노드로 보내려면 nodeSelector나 nodeAffinity가 함께 필요합니다.' },
    { q: 'NoSchedule과 NoExecute의 차이는?', options: ['같다', 'NoSchedule은 새 Pod만 막고, NoExecute는 견디지 못하는 실행 중 Pod도 내보낸다', 'NoExecute는 새 Pod만 막는다', 'NoSchedule은 노드를 끈다'], answer: 1, why: '실행 중 Pod에 영향을 주는 것은 NoExecute뿐입니다(tolerationSeconds로 유예 가능).' },
  ],
  pdb: [
    { q: 'PDB가 막을 수 있는 것은?', options: ['노드 전원 장애', 'kubectl delete pod', 'kubectl drain의 Pod 축출', 'OOMKilled'], answer: 2, why: 'PDB는 Eviction API를 거치는 자발적 중단만 제한합니다. 직접 삭제와 비자발적 중단은 막지 못합니다.' },
    { q: 'replicas 3, minAvailable 3이면?', options: ['drain이 정상 진행된다', 'disruptionsAllowed가 0이라 drain이 끝나지 않는다', 'PDB가 무시된다', 'replicas가 4로 늘어난다'], answer: 1, why: 'Ready 3 − minAvailable 3 = 0. 축출이 계속 429로 거부됩니다. replicas를 늘리거나 maxUnavailable을 쓰세요.' },
  ],
  hpa: [
    { q: 'replicas 4, 현재 CPU 사용률 90%, 목표 60%이면 HPA의 원하는 replicas는?', options: ['5', '6', '7', '4'], answer: 1, why: 'ceil(4 × 90/60) = ceil(6) = 6. 비율 차이가 허용 오차(기본 10%)를 넘으므로 조정합니다.' },
    { q: 'HPA의 CPU 사용률은 무엇에 대한 비율인가?', options: ['노드 CPU 전체', 'Pod CPU requests', 'CPU limits', '클러스터 CPU'], answer: 1, why: '사용률 = 실제 사용량 / requests. requests가 없는 컨테이너가 있으면 CPU 사용률 기반 HPA는 계산할 수 없습니다.' },
  ],
  netpol: [
    { q: 'NetworkPolicy에 "거부" 규칙을 직접 쓸 수 있나?', options: ['예, deny 필드로', '아니요. 정책에 선택된 Pod는 격리되고, 허용 규칙의 합만 통과한다', '예, priority로', 'CNI 설정으로만'], answer: 1, why: 'Kubernetes NetworkPolicy API는 허용 목록만 있습니다. 여러 정책은 합집합(OR)으로 더해집니다.' },
    { q: 'from 아래 한 항목에 namespaceSelector와 podSelector를 함께 쓰면?', options: ['OR', 'AND — 그 네임스페이스의 그 Pod만', '오류', 'podSelector만 적용'], answer: 1, why: '같은 항목 안이면 AND, 대시(-)로 나눈 별도 항목이면 OR입니다.' },
  ],
  rbac: [
    { q: 'RoleBinding으로 ClusterRole view를 연결하면 적용 범위는?', options: ['클러스터 전체', '그 RoleBinding의 네임스페이스', 'kube-system', '적용되지 않음'], answer: 1, why: 'RoleBinding은 항상 자기 네임스페이스 안에서만 권한을 줍니다. 클러스터 범위 리소스(Node 등)는 줄 수 없습니다.' },
    { q: 'pods에 get 권한이 있으면 kubectl logs도 될까?', options: ['된다', '안 된다 — pods/log 서브리소스 권한이 따로 필요', 'list가 있으면 된다', 'ClusterRole이면 된다'], answer: 1, why: 'log·exec·portforward는 별도 서브리소스입니다. resources에 pods/log를 적어야 합니다.' },
  ],
  storage: [
    { q: 'storageClassName을 생략한 PVC는?', options: ['정적 PV만 찾는다', '기본 StorageClass가 채워진다(있다면)', '항상 Pending', '오류'], answer: 1, why: 'DefaultStorageClass admission이 기본 클래스를 채웁니다. 반대로 ""(빈 문자열)을 명시하면 동적 프로비저닝을 쓰지 않습니다.' },
    { q: 'WaitForFirstConsumer PVC가 Pod 없이 Pending인 것은?', options: ['장애다', '정상 — Pod가 노드를 정할 때까지 볼륨 생성을 미룬다', 'StorageClass가 없다', '용량 부족'], answer: 1, why: '노드·zone에 묶인 스토리지에서 Pod와 볼륨의 위치가 어긋나지 않게 하려는 설계입니다.' },
  ],
};
