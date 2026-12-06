// Sequence flows for the "흐름 재생" lessons. Each message optionally names the real evidence
// (Event reason / Pod condition / field) that proves the step happened on a live cluster.
export type Lane = { id: string; label: string; where: string };
export type Evidence = { event?: string[]; condition?: string; field?: 'creationTimestamp' | 'podIP' | 'nodeName' | 'ownerReferences' };
export type FlowStep = { from: string; to: string; label: string; detail: string; evidence?: Evidence; async?: boolean };
export type Flow = { id: string; title: string; summary: string; lanes: Lane[]; steps: FlowStep[]; refs: string[] };

export const FLOWS: Flow[] = [
  {
    id: 'pod', title: 'kubectl apply부터 Pod Ready까지', summary: '한 줄 명령 뒤에서 7개 컴포넌트가 watch로 이어 달리기를 합니다. 실제 Pod를 고르면 각 단계의 증거(Event·조건·필드)를 시각과 함께 보여 줍니다.',
    refs: ['k8s-components', 'k8s-controller', 'k8s-scheduler', 'k8s-pod-conditions', 'k8s-cri'],
    lanes: [
      { id: 'user', label: 'kubectl', where: '사용자 PC' }, { id: 'api', label: 'API Server', where: 'Control Plane' }, { id: 'etcd', label: 'etcd', where: 'Control Plane' },
      { id: 'cm', label: 'Controller Manager', where: 'Control Plane' }, { id: 'sched', label: 'Scheduler', where: 'Control Plane' }, { id: 'kubelet', label: 'kubelet', where: '워커 노드' }, { id: 'cri', label: '런타임 + CNI', where: '워커 노드' },
    ],
    steps: [
      { from: 'user', to: 'api', label: 'POST Deployment', detail: 'kubectl이 YAML을 JSON으로 바꿔 HTTPS로 보냅니다. API Server는 인증(누구인가) → 인가(RBAC: 해도 되는가) → admission(정책·기본값·PSA) → 스키마 검증 순서로 처리합니다.' },
      { from: 'api', to: 'etcd', label: '원하는 상태 저장', detail: '검증된 객체가 etcd에 저장되면 resourceVersion이 붙고 201 Created가 반환됩니다. 이 시점엔 Pod가 하나도 없습니다 — "원하는 상태"만 기록됐습니다.' },
      { from: 'api', to: 'cm', label: 'watch: Deployment 추가됨', detail: 'Deployment 컨트롤러는 API Server를 watch하고 있다가 새 객체를 받습니다. 컴포넌트끼리 직접 호출하지 않고 모두 API Server를 통해서만 대화합니다.', async: true },
      { from: 'cm', to: 'api', label: 'ReplicaSet 생성 → Pod 생성', detail: 'Deployment 컨트롤러가 ReplicaSet을, ReplicaSet 컨트롤러가 Pod 객체를 만듭니다. 이때 Pod는 spec.nodeName이 비어 있는 Pending 상태입니다. ownerReferences로 부모가 기록됩니다.', evidence: { event: ['SuccessfulCreate'], field: 'ownerReferences' } },
      { from: 'api', to: 'sched', label: 'watch: nodeName 없는 Pod', detail: 'Scheduler는 배정되지 않은 Pod만 watch합니다. Filter(자원·taint·affinity 등 조건)로 후보를 거르고 Score로 순위를 매깁니다.', async: true },
      { from: 'sched', to: 'api', label: 'Binding (nodeName 기록)', detail: '선택한 노드를 Binding으로 기록합니다. Scheduler는 컨테이너를 실행하지 않습니다 — 자리만 정합니다.', evidence: { event: ['Scheduled'], condition: 'PodScheduled', field: 'nodeName' } },
      { from: 'api', to: 'kubelet', label: 'watch: 내 노드의 Pod', detail: '해당 노드의 kubelet이 자기에게 배정된 Pod를 받습니다.', async: true },
      { from: 'kubelet', to: 'cri', label: '샌드박스 + 네트워크', detail: 'kubelet이 CRI로 Pod 샌드박스를 만들고, 런타임이 CNI 플러그인을 호출해 네트워크 네임스페이스와 Pod IP를 준비합니다.', evidence: { condition: 'PodReadyToStartContainers', field: 'podIP' } },
      { from: 'kubelet', to: 'cri', label: '이미지 Pull · 컨테이너 시작', detail: 'init 컨테이너가 있으면 순서대로 끝낸 뒤 앱 컨테이너 이미지를 받고 시작합니다. 실패하면 ErrImagePull/ImagePullBackOff, CrashLoopBackOff가 여기서 생깁니다.', evidence: { event: ['Pulling', 'Pulled', 'Created', 'Started'], condition: 'Initialized' } },
      { from: 'kubelet', to: 'api', label: '상태 보고: Ready', detail: 'readinessProbe가 성공하면 kubelet이 ContainersReady, Ready 조건을 True로 보고합니다. 이제부터 Service 엔드포인트에 ready=true로 포함됩니다.', evidence: { condition: 'Ready' } },
      { from: 'api', to: 'cm', label: 'EndpointSlice 갱신', detail: 'EndpointSlice 컨트롤러가 selector에 맞는 Ready Pod를 EndpointSlice에 넣고, 모든 노드의 kube-proxy(또는 CNI)가 규칙을 갱신합니다.', async: true },
    ],
  },
  {
    id: 'service', title: 'Service 요청이 Pod에 닿기까지', summary: 'Pod 안의 앱이 http://web 으로 요청할 때 DNS, 가상 IP, kube-proxy 규칙, CNI를 거치는 과정입니다. 실제 클러스터에서는 토폴로지 화면의 "트래픽 따라가기"로 실제 객체 위에서 볼 수 있습니다.',
    refs: ['k8s-dns', 'k8s-virtual-ips', 'k8s-kube-proxy', 'k8s-networking', 'k8s-netpol'],
    lanes: [
      { id: 'app', label: '클라이언트 Pod', where: 'worker-1' }, { id: 'dns', label: 'CoreDNS', where: 'kube-system' }, { id: 'rules', label: 'kube-proxy 규칙', where: 'worker-1 커널' },
      { id: 'cni', label: 'CNI 네트워크', where: '노드 간' }, { id: 'pol', label: 'NetworkPolicy', where: 'CNI가 적용' }, { id: 'dst', label: '대상 Pod', where: 'worker-2' },
    ],
    steps: [
      { from: 'app', to: 'dns', label: 'web → A 레코드?', detail: 'Pod의 /etc/resolv.conf는 kube-dns Service IP를 nameserver로, <ns>.svc.cluster.local을 search로 가집니다. 그래서 "web"만 써도 web.<ns>.svc.cluster.local로 질의됩니다.' },
      { from: 'dns', to: 'app', label: 'ClusterIP 응답', detail: 'CoreDNS는 API Server를 watch해 Service의 ClusterIP를 답합니다. Headless Service(clusterIP: None)라면 Pod IP 목록을 직접 답합니다.' },
      { from: 'app', to: 'rules', label: 'ClusterIP:80으로 전송', detail: 'ClusterIP는 어떤 NIC에도 붙어 있지 않은 가상 IP입니다. 패킷이 노드 커널을 지날 때 kube-proxy가 만든 규칙(iptables/IPVS/nftables)에 걸립니다.' },
      { from: 'rules', to: 'rules', label: 'DNAT → 엔드포인트 하나', detail: 'Ready 엔드포인트 중 하나를 골라 목적지를 PodIP:targetPort로 바꿉니다(DNAT). 엔드포인트가 0개면 여기서 거부됩니다. conntrack이 연결을 기억해 응답은 반대로 변환됩니다.' },
      { from: 'rules', to: 'cni', label: '다른 노드의 Pod IP로 라우팅', detail: '같은 노드면 veth/브리지로 바로, 다른 노드면 CNI 방식(라우팅, VXLAN/IPIP 캡슐화, eBPF 등)으로 노드 사이를 건넙니다. NAT 없이 Pod IP 그대로 도달하는 것이 Kubernetes 네트워크 모델입니다.' },
      { from: 'cni', to: 'pol', label: '정책 검사', detail: '대상 Pod를 선택하는 Ingress NetworkPolicy가 있으면 허용 규칙에 맞아야 통과합니다(출발 Pod의 Egress 정책도 마찬가지). 적용 주체는 CNI이므로 CNI가 지원하지 않으면 정책은 무시됩니다.' },
      { from: 'pol', to: 'dst', label: 'targetPort 도착', detail: '컨테이너가 targetPort에서 listen 중이면 응답합니다. targetPort가 이름이면 Pod의 containerPort 이름으로 해석됩니다.' },
    ],
  },
];
