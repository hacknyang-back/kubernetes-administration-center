// Resource kinds KAC presents. Adding a kind (incl. a CRD) = add an entry; kinds the cluster
// doesn't serve (per discovery) are shown as "미설치/미지원" instead of failing.
export type KindDef = {
  kind: string; group: string; version: string; resource: string; namespaced: boolean;
  area: 'cluster' | 'workloads' | 'network' | 'storage' | 'config' | 'security' | 'ops';
  ko: string; short?: string; refs: string[]; concept: string; detail?: string;
};

const K = (kind: string, group: string, version: string, resource: string, namespaced: boolean, area: KindDef['area'], ko: string, refs: string[], concept: string, detail?: string): KindDef =>
  ({ kind, group, version, resource, namespaced, area, ko, refs, concept, detail });

export const KINDS: KindDef[] = [
  K('Node', '', 'v1', 'nodes', false, 'cluster', '노드', ['k8s-nodes'], 'Pod가 실제로 실행되는 머신(VM·물리 서버). kubelet이 API Server에 상태를 보고하고, Lease를 주기적으로 갱신해 살아 있음을 알립니다.'),
  K('Namespace', '', 'v1', 'namespaces', false, 'cluster', '네임스페이스', ['k8s-namespaces', 'k8s-psa'], '리소스 이름의 범위를 나누는 단위. 권한(RBAC)·할당량(ResourceQuota)·Pod Security 수준을 네임스페이스 단위로 적용합니다.'),
  K('Pod', '', 'v1', 'pods', true, 'workloads', '파드', ['k8s-pod', 'k8s-pod-lifecycle'], '함께 스케줄되는 컨테이너 묶음이자 가장 작은 배포 단위. 같은 Pod의 컨테이너는 네트워크 네임스페이스(IP)를 공유합니다. 보통 직접 만들지 않고 컨트롤러가 만듭니다.'),
  K('Deployment', 'apps', 'v1', 'deployments', true, 'workloads', '디플로이먼트', ['k8s-deployment'], 'Pod 템플릿이 바뀔 때마다 새 ReplicaSet을 만들고 점진적으로 교체(롤링 업데이트)하는 컨트롤러. 이전 ReplicaSet은 revisionHistoryLimit만큼 남아 롤백에 쓰입니다.'),
  K('ReplicaSet', 'apps', 'v1', 'replicasets', true, 'workloads', '레플리카셋', ['k8s-replicaset'], '지정한 수의 동일한 Pod를 유지합니다. 보통 Deployment가 관리하며, pod-template-hash 라벨로 자신의 Pod를 구분합니다.'),
  K('StatefulSet', 'apps', 'v1', 'statefulsets', true, 'workloads', '스테이트풀셋', ['k8s-statefulset'], '고정된 이름(서수)과 Pod별 PVC를 가진 Pod를 순서대로 관리합니다. governing(Headless) Service로 Pod별 DNS 이름을 제공합니다.'),
  K('DaemonSet', 'apps', 'v1', 'daemonsets', true, 'workloads', '데몬셋', ['k8s-daemonset'], '조건에 맞는 모든 노드에 Pod를 하나씩 실행합니다. CNI·kube-proxy·로그 수집기처럼 노드마다 필요한 구성 요소에 씁니다.'),
  K('Job', 'batch', 'v1', 'jobs', true, 'workloads', '잡', ['k8s-job'], '완료될 때까지 Pod를 실행합니다. 실패 시 backoffLimit까지 재시도합니다.'),
  K('CronJob', 'batch', 'v1', 'cronjobs', true, 'workloads', '크론잡', ['k8s-cronjob'], '일정(cron 형식)에 따라 Job을 만듭니다.'),
  K('Service', '', 'v1', 'services', true, 'network', '서비스', ['k8s-service', 'k8s-kube-proxy'], 'selector로 고른 Pod 집합에 안정적인 가상 IP(ClusterIP)와 DNS 이름을 줍니다. 가상 IP는 NIC에 붙은 주소가 아니라 kube-proxy(또는 CNI)가 만든 규칙으로만 존재합니다.'),
  K('EndpointSlice', 'discovery.k8s.io', 'v1', 'endpointslices', true, 'network', '엔드포인트 슬라이스', ['k8s-endpointslices', 'k8s-endpoints-deprecation'], 'Service 뒤에 있는 실제 Pod 주소 목록. ready/serving/terminating 조건을 갖습니다. v1 Endpoints는 v1.33부터 폐기(deprecated)되어 KAC는 EndpointSlice만 사용합니다.'),
  K('Ingress', 'networking.k8s.io', 'v1', 'ingresses', true, 'network', '인그레스', ['k8s-ingress', 'k8s-ingress-controllers', 'k8s-ingress-nginx-retirement'], 'HTTP(S) 라우팅 규칙. 규칙을 실제로 처리하는 Ingress 컨트롤러가 있어야 동작합니다. Ingress NGINX 컨트롤러는 2026년 3월 은퇴했습니다.'),
  K('IngressClass', 'networking.k8s.io', 'v1', 'ingressclasses', false, 'network', '인그레스 클래스', ['k8s-ingress'], '어떤 컨트롤러가 Ingress를 처리할지 지정합니다.'),
  K('NetworkPolicy', 'networking.k8s.io', 'v1', 'networkpolicies', true, 'network', '네트워크 정책', ['k8s-netpol'], 'Pod 간 트래픽 허용 규칙. 정책이 Pod를 선택하면 그 방향(ingress/egress)은 허용 규칙에 맞는 트래픽만 통과합니다. 실제 적용은 CNI 플러그인이 지원해야 합니다.'),
  K('ServiceCIDR', 'networking.k8s.io', 'v1', 'servicecidrs', false, 'network', '서비스 CIDR', ['k8s-servicecidr'], 'Service ClusterIP를 할당하는 IP 대역 (v1.33 GA).'),
  K('Gateway', 'gateway.networking.k8s.io', 'v1', 'gateways', true, 'network', '게이트웨이', ['k8s-gateway'], 'Gateway API의 진입점(리스너). Gateway API는 CRD로 별도 설치하는 API이며 구현체(GatewayClass의 컨트롤러)가 필요합니다.'),
  K('GatewayClass', 'gateway.networking.k8s.io', 'v1', 'gatewayclasses', false, 'network', '게이트웨이 클래스', ['k8s-gateway'], 'Gateway를 구현하는 컨트롤러 종류.'),
  K('HTTPRoute', 'gateway.networking.k8s.io', 'v1', 'httproutes', true, 'network', 'HTTP 라우트', ['k8s-gateway'], 'Gateway에 붙어 HTTP 요청을 Service로 보내는 규칙.'),
  K('PersistentVolumeClaim', '', 'v1', 'persistentvolumeclaims', true, 'storage', 'PVC', ['k8s-pv'], 'Pod가 요청하는 저장소. StorageClass가 있으면 동적으로 PV가 만들어져 바인딩됩니다. WaitForFirstConsumer 모드면 Pod가 생길 때까지 Pending이 정상입니다.'),
  K('PersistentVolume', '', 'v1', 'persistentvolumes', false, 'storage', 'PV', ['k8s-pv'], '클러스터에 준비된 실제 저장소 조각. PVC와 1:1로 바인딩됩니다.'),
  K('StorageClass', 'storage.k8s.io', 'v1', 'storageclasses', false, 'storage', '스토리지 클래스', ['k8s-storageclass', 'k8s-volume-expansion'], '동적 프로비저닝 방식(프로비저너, 파라미터, 바인딩 모드, 확장 허용)을 정의합니다.'),
  K('CSIDriver', 'storage.k8s.io', 'v1', 'csidrivers', false, 'storage', 'CSI 드라이버', ['k8s-csi'], '클러스터에 등록된 CSI 저장소 드라이버.'),
  K('VolumeAttachment', 'storage.k8s.io', 'v1', 'volumeattachments', false, 'storage', '볼륨 연결', ['k8s-csi'], 'CSI 볼륨을 특정 노드에 연결(attach)한 상태.'),
  K('ConfigMap', '', 'v1', 'configmaps', true, 'config', '컨피그맵', ['k8s-configmap'], '설정 값을 Pod에 환경 변수나 파일로 전달합니다.'),
  K('Secret', '', 'v1', 'secrets', true, 'config', '시크릿', ['k8s-secret'], '민감한 값을 담습니다. base64는 암호화가 아닙니다 — KAC는 값을 기본 마스킹합니다.'),
  K('ResourceQuota', '', 'v1', 'resourcequotas', true, 'config', '리소스 쿼터', ['k8s-quota'], '네임스페이스 전체가 쓸 수 있는 자원·객체 수의 상한.'),
  K('LimitRange', '', 'v1', 'limitranges', true, 'config', '리밋 레인지', ['k8s-limitrange'], '컨테이너별 requests/limits 기본값과 범위.'),
  K('PriorityClass', 'scheduling.k8s.io', 'v1', 'priorityclasses', false, 'config', '우선순위 클래스', ['k8s-priority'], 'Pod 우선순위. 자원이 부족하면 낮은 우선순위 Pod가 선점(preemption)될 수 있습니다.'),
  K('HorizontalPodAutoscaler', 'autoscaling', 'v2', 'horizontalpodautoscalers', true, 'config', 'HPA', ['k8s-hpa', 'k8s-metrics'], '측정값(CPU·메모리 등)에 따라 replicas를 조절합니다. Metrics API가 필요합니다.'),
  K('PodDisruptionBudget', 'policy', 'v1', 'poddisruptionbudgets', true, 'config', 'PDB', ['k8s-pdb'], '자발적 중단(drain, eviction) 때 동시에 내려갈 수 있는 Pod 수를 제한합니다.'),
  K('ServiceAccount', '', 'v1', 'serviceaccounts', true, 'security', '서비스 어카운트', ['k8s-sa'], 'Pod 안의 프로세스가 API Server에 접근할 때 쓰는 신원.'),
  K('Role', 'rbac.authorization.k8s.io', 'v1', 'roles', true, 'security', '롤', ['k8s-rbac'], '네임스페이스 안의 권한 묶음.'),
  K('ClusterRole', 'rbac.authorization.k8s.io', 'v1', 'clusterroles', false, 'security', '클러스터 롤', ['k8s-rbac'], '클러스터 범위(또는 여러 네임스페이스에 재사용하는) 권한 묶음.'),
  K('RoleBinding', 'rbac.authorization.k8s.io', 'v1', 'rolebindings', true, 'security', '롤 바인딩', ['k8s-rbac'], '사용자·그룹·ServiceAccount에 Role/ClusterRole을 네임스페이스 안에서 부여합니다.'),
  K('ClusterRoleBinding', 'rbac.authorization.k8s.io', 'v1', 'clusterrolebindings', false, 'security', '클러스터 롤 바인딩', ['k8s-rbac'], 'ClusterRole을 클러스터 전체에 부여합니다.'),
  K('Event', 'events.k8s.io', 'v1', 'events', true, 'ops', '이벤트', ['k8s-events'], '컨트롤러·kubelet·스케줄러가 남기는 기록. 기본 보존 1시간(--event-ttl).'),
  K('Lease', 'coordination.k8s.io', 'v1', 'leases', true, 'cluster', '리스', ['k8s-nodes'], '노드 하트비트(kube-node-lease)와 컨트롤러 리더 선출에 쓰입니다.'),
];

export const kindByName = (kind: string) => KINDS.find((k) => k.kind === kind);
export const kindByResource = (group: string, resource: string) => KINDS.find((k) => k.group === group && k.resource === resource);
export const gvrKey = (k: { group: string; version: string; resource: string }) => `${k.group || 'core'}/${k.version}/${k.resource}`;
