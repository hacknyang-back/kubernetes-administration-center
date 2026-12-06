// NetworkPolicy lab: a small "shop" app whose connectivity is computed with the SAME evaluator
// KAC uses for real clusters (netpol.ts evaluateTraffic). Policies are real NetworkPolicy objects.
// https://kubernetes.io/docs/concepts/services-networking/network-policies/
import { evaluateTraffic, type Verdict } from './netpol.ts';

const ns = (name: string, extra: Record<string, string> = {}) => ({ name, labels: { 'kubernetes.io/metadata.name': name, ...extra } });
const pod = (name: string, namespace: string, labels: Record<string, string>, ip: string, ports: { name: string; containerPort: number; protocol?: string }[] = []) =>
  ({ metadata: { name, namespace, labels }, spec: { containers: [{ name: 'app', ports }] }, status: { podIP: ip, podIPs: [{ ip }] } });

export type Flow = { id: string; src: string; dst: string; port: number; protocol: 'TCP' | 'UDP'; label: string; want: 'allow' | 'deny' };
export type NetpolLab = { namespaces: { name: string; labels: Record<string, string> }[]; pods: any[]; policies: any[]; log: { t: number; text: string }[]; t: number };
export type NetpolAction = { type: 'apply'; policy: any } | { type: 'delete'; namespace: string; name: string } | { type: 'reset' };

export function createNetpolLab(): NetpolLab {
  return {
    t: 0, log: [], policies: [],
    namespaces: [ns('shop', { team: 'shop' }), ns('monitoring', { team: 'ops' }), ns('kube-system')],
    pods: [
      pod('frontend', 'shop', { app: 'frontend', tier: 'web' }, '10.244.1.10', [{ name: 'http', containerPort: 80 }]),
      pod('backend', 'shop', { app: 'backend', tier: 'api' }, '10.244.2.11', [{ name: 'http', containerPort: 8080 }]),
      pod('db', 'shop', { app: 'db', tier: 'data' }, '10.244.3.12', [{ name: 'postgres', containerPort: 5432 }]),
      pod('prometheus', 'monitoring', { app: 'prometheus' }, '10.244.1.20', [{ name: 'web', containerPort: 9090 }]),
      pod('coredns', 'kube-system', { 'k8s-app': 'kube-dns' }, '10.244.0.2', [{ name: 'dns', containerPort: 53, protocol: 'UDP' }]),
    ],
  };
}

/** The connections the lab watches, with the intended end state of the lesson. */
export const FLOWS: Flow[] = [
  { id: 'fe-be', src: 'shop/frontend', dst: 'shop/backend', port: 8080, protocol: 'TCP', label: 'frontend → backend :8080', want: 'allow' },
  { id: 'be-db', src: 'shop/backend', dst: 'shop/db', port: 5432, protocol: 'TCP', label: 'backend → db :5432', want: 'allow' },
  { id: 'fe-db', src: 'shop/frontend', dst: 'shop/db', port: 5432, protocol: 'TCP', label: 'frontend → db :5432', want: 'deny' },
  { id: 'mon-be', src: 'monitoring/prometheus', dst: 'shop/backend', port: 8080, protocol: 'TCP', label: 'prometheus → backend :8080 (메트릭 수집)', want: 'allow' },
  { id: 'fe-dns', src: 'shop/frontend', dst: 'kube-system/coredns', port: 53, protocol: 'UDP', label: 'frontend → DNS :53/UDP', want: 'allow' },
  { id: 'be-dns', src: 'shop/backend', dst: 'kube-system/coredns', port: 53, protocol: 'UDP', label: 'backend → DNS :53/UDP', want: 'allow' },
];

const meta = (name: string) => ({ name, namespace: 'shop', labels: { 'app.kubernetes.io/managed-by': 'hacknyang-kac' } });
const np = (name: string, spec: any) => ({ apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: meta(name), spec });
/** Policy library shown in the lab (each is a complete, valid manifest). */
export const POLICY_LIBRARY: { id: string; title: string; why: string; policy: any }[] = [
  { id: 'deny-ingress', title: '기본 차단: 들어오는 트래픽', why: 'podSelector: {} 는 네임스페이스의 모든 Pod를 선택합니다. 허용 규칙(ingress)이 비어 있으므로 shop의 모든 Pod가 Ingress 격리됩니다.', policy: np('default-deny-ingress', { podSelector: {}, policyTypes: ['Ingress'] }) },
  { id: 'fe-to-be', title: 'frontend → backend 허용', why: 'backend를 선택하고, 같은 네임스페이스의 app=frontend Pod에서 오는 8080/TCP만 허용합니다.', policy: np('allow-frontend-to-backend', { podSelector: { matchLabels: { app: 'backend' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: { matchLabels: { app: 'frontend' } } }], ports: [{ protocol: 'TCP', port: 8080 }] }] }) },
  { id: 'be-to-db', title: 'backend → db 허용', why: 'db로는 backend만, 5432/TCP로만 들어올 수 있습니다. frontend는 db를 직접 볼 수 없습니다.', policy: np('allow-backend-to-db', { podSelector: { matchLabels: { app: 'db' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: { matchLabels: { app: 'backend' } } }], ports: [{ protocol: 'TCP', port: 5432 }] }] }) },
  { id: 'deny-egress', title: '기본 차단: 나가는 트래픽', why: 'Egress도 격리합니다. 이제 shop의 Pod는 허용된 곳으로만 나갈 수 있습니다 — DNS도 포함입니다!', policy: np('default-deny-egress', { podSelector: {}, policyTypes: ['Egress'] }) },
  { id: 'allow-dns', title: 'DNS 질의 허용 (kube-system/kube-dns)', why: 'namespaceSelector와 podSelector를 같은 항목에 함께 쓰면 AND입니다: "kube-system 네임스페이스의 k8s-app=kube-dns Pod". UDP와 TCP 53을 모두 엽니다.', policy: np('allow-dns-egress', { podSelector: {}, policyTypes: ['Egress'], egress: [{ to: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'kube-system' } }, podSelector: { matchLabels: { 'k8s-app': 'kube-dns' } } }], ports: [{ protocol: 'UDP', port: 53 }, { protocol: 'TCP', port: 53 }] }] }) },
  { id: 'egress-in-ns', title: '네임스페이스 내부로 나가기 허용', why: 'Egress 격리 후에는 보내는 쪽도 허용이 필요합니다. to: podSelector: {} = 같은 네임스페이스의 모든 Pod.', policy: np('allow-egress-same-namespace', { podSelector: {}, policyTypes: ['Egress'], egress: [{ to: [{ podSelector: {} }] }] }) },
  { id: 'mon-to-be', title: 'monitoring 네임스페이스 → backend 허용', why: '다른 네임스페이스에서 오는 트래픽은 namespaceSelector로 허용합니다. kubernetes.io/metadata.name 라벨은 API Server가 모든 네임스페이스에 자동으로 붙입니다.', policy: np('allow-monitoring-to-backend', { podSelector: { matchLabels: { app: 'backend' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'monitoring' } } }], ports: [{ protocol: 'TCP', port: 8080 }] }] }) },
  { id: 'or-trap', title: '실수 예시: OR가 되어 버린 규칙', why: '"- namespaceSelector"와 "- podSelector"를 별도 항목(대시 두 개)으로 쓰면 OR입니다. 그래서 monitoring의 모든 Pod 또는 shop의 모든 Pod가 db에 들어갈 수 있게 됩니다.', policy: np('db-allow-or-mistake', { podSelector: { matchLabels: { app: 'db' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'monitoring' } } }, { podSelector: {} }] }] }) },
];

const key = (o: any) => `${o.metadata.namespace}/${o.metadata.name}`;
export function netpolAct(prev: NetpolLab, a: NetpolAction): NetpolLab {
  if (a.type === 'reset') return createNetpolLab();
  const st: NetpolLab = structuredClone(prev); st.t++;
  if (a.type === 'apply') {
    const p = a.policy;
    if (p?.kind !== 'NetworkPolicy' || !p.metadata?.name) { st.log.push({ t: st.t, text: '거부: kind: NetworkPolicy와 metadata.name이 필요합니다' }); return st; }
    p.metadata.namespace ??= 'shop';
    st.policies = st.policies.filter((x) => key(x) !== key(p)).concat(p);
    st.log.push({ t: st.t, text: `kubectl apply -f ${p.metadata.name}.yaml -n ${p.metadata.namespace}` });
  } else {
    st.policies = st.policies.filter((x) => key(x) !== `${a.namespace}/${a.name}`);
    st.log.push({ t: st.t, text: `kubectl delete networkpolicy ${a.name} -n ${a.namespace}` });
  }
  return st;
}

export type FlowResult = Flow & { verdict: Verdict; allowed: boolean };
export function evaluateFlows(st: NetpolLab, flows: Flow[] = FLOWS): FlowResult[] {
  const nsLabels = Object.fromEntries(st.namespaces.map((n) => [n.name, n.labels]));
  const find = (k: string) => st.pods.find((p) => key(p) === k)!;
  return flows.map((f) => { const verdict = evaluateTraffic(st.policies, nsLabels, find(f.src), find(f.dst), f.port, f.protocol); return { ...f, verdict, allowed: verdict.allowed }; });
}
export const flowAllowed = (st: NetpolLab, id: string) => evaluateFlows(st).find((f) => f.id === id)!.allowed;
export const hasPolicy = (st: NetpolLab, name: string) => st.policies.some((p) => p.metadata.name === name);

/** Plain-language reason for one verdict (what a student should read). */
export function explainVerdict(r: FlowResult): string {
  const v = r.verdict; const parts: string[] = [];
  parts.push(v.egress.isolated ? (v.egress.allowedBy.length ? `보내는 쪽 Egress: ${v.egress.allowedBy.join(', ')}가 허용` : '보내는 쪽 Egress: 격리됐는데 이 목적지·포트를 허용하는 정책이 없음 → 차단') : '보내는 쪽은 Egress 정책에 선택되지 않음 → 나가는 것은 모두 허용');
  parts.push(v.ingress.isolated ? (v.ingress.allowedBy.length ? `받는 쪽 Ingress: ${v.ingress.allowedBy.join(', ')}가 허용` : '받는 쪽 Ingress: 격리됐는데 이 출발지·포트를 허용하는 정책이 없음 → 차단') : '받는 쪽은 Ingress 정책에 선택되지 않음 → 들어오는 것은 모두 허용');
  return parts.join(' · ') + ` ⇒ ${r.allowed ? '허용 (양쪽 모두 허용해야 통신 가능)' : '차단'}`;
}
