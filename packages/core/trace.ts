// "트래픽 따라가기": the path a request from a Pod to a Service takes, built from real objects.
// Hops are tagged observed/derived/concept. This is NOT a packet capture — it explains what the
// spec says should happen (DNS → VIP → kube-proxy DNAT → CNI → NetworkPolicy → targetPort).
// https://kubernetes.io/docs/reference/networking/virtual-ips/
import { evaluateTraffic, type Verdict } from './netpol.ts';
import { matchMap } from './selector.ts';

export type Hop = { id: string; title: string; detail: string; source: 'observed' | 'derived' | 'concept'; anchor: string; ok: boolean };
export type TraceEndpoint = { pod: string; namespace: string; ip: string; node: string | null; ready: boolean; sameNode: boolean; targetPort: number | null; verdict: Verdict | null };
export type Trace = { result: 'ok' | 'not-found' | 'external-name' | 'no-endpoints' | 'policy-denied' | 'dns-blocked'; hops: Hop[]; endpoints: TraceEndpoint[]; chosen: string | null; port: { port: number; protocol: string; name?: string } | null };
export type TraceCtx = { domain: string | null; proxyMode: string | null; proxyPresent: boolean; cni: string | null; nsLabels: Record<string, Record<string, string>> };

const podKey = (p: any) => `pod:${p.metadata.namespace}/${p.metadata.name}`;
const ipOf = (p: any) => p?.status?.podIP ?? null;

/** Resolve a Service targetPort (number or containerPort name) against a concrete Pod. */
export function resolveTargetPort(tp: any, pod: any, fallback: number): number | null {
  if (tp === undefined || tp === null) return fallback;
  if (typeof tp === 'number' || /^\d+$/.test(String(tp))) return +tp;
  const cp = (pod?.spec?.containers ?? []).flatMap((c: any) => c.ports ?? []).find((p: any) => p.name === tp);
  return cp ? cp.containerPort : null;
}

export function tracePath(s: Record<string, any[]>, src: { namespace: string; name: string }, svcRef: { namespace: string; name: string }, ctx: TraceCtx, opt: { port?: number; endpoint?: string } = {}): Trace {
  const pods = s.pods ?? []; const nodes = s.nodes ?? []; const pols = s.networkpolicies ?? [];
  const sp = pods.find((p) => p.metadata.namespace === src.namespace && p.metadata.name === src.name);
  const svc = (s.services ?? []).find((x) => x.metadata.namespace === svcRef.namespace && x.metadata.name === svcRef.name);
  const hops: Hop[] = [];
  const out = (result: Trace['result'], endpoints: TraceEndpoint[] = [], chosen: string | null = null, port: Trace['port'] = null): Trace => ({ result, hops, endpoints, chosen, port });
  if (!sp || !svc) { hops.push({ id: 'missing', title: '대상을 찾을 수 없음', detail: !sp ? `Pod ${src.namespace}/${src.name} 없음` : `Service ${svcRef.namespace}/${svcRef.name} 없음`, source: 'observed', anchor: '', ok: false }); return out('not-found'); }

  const nodeIp = (n: string | null) => (nodes.find((x) => x.metadata.name === n)?.status?.addresses ?? []).find((a: any) => a.type === 'InternalIP')?.address ?? '?';
  const srcNode = sp.spec?.nodeName ?? null;
  hops.push({ id: 'src', title: '출발 Pod', detail: `${sp.metadata.namespace}/${sp.metadata.name} · IP ${ipOf(sp) ?? '없음'} · 노드 ${srcNode ?? '미배정'}${sp.spec?.hostNetwork ? ' · hostNetwork(노드 IP 공유)' : ''}`, source: 'observed', anchor: podKey(sp), ok: !!ipOf(sp) });

  const sameNs = svc.metadata.namespace === sp.metadata.namespace;
  const fqdn = `${svc.metadata.name}.${svc.metadata.namespace}.svc.${ctx.domain ?? '<cluster-domain>'}`;
  const ports = svc.spec?.ports ?? [];
  const port = ports.find((p: any) => !opt.port || p.port === opt.port) ?? ports[0] ?? null;
  const portInfo = port ? { port: port.port, protocol: port.protocol ?? 'TCP', name: port.name } : null;

  // 1. DNS — also checks the classic gotcha: an Egress policy that forgets UDP/53 breaks every name lookup
  const dnsSvc = (s.services ?? []).find((x) => x.metadata.namespace === 'kube-system' && (x.metadata.labels?.['k8s-app'] === 'kube-dns' || x.metadata.name === 'kube-dns'));
  const dnsPods = dnsSvc ? pods.filter((p) => p.metadata.namespace === 'kube-system' && dnsSvc.spec?.selector && matchMap(dnsSvc.spec.selector, p.metadata.labels) && ipOf(p)) : [];
  const dnsPod = dnsPods[0];
  let dnsOk = true;
  if (dnsPod) {
    const v = evaluateTraffic(pols, ctx.nsLabels, sp, dnsPod, 53, 'UDP');
    dnsOk = v.allowed;
    hops.push({ id: 'dns', title: 'DNS 질의', detail: `"${sameNs ? svc.metadata.name : `${svc.metadata.name}.${svc.metadata.namespace}`}" → ${fqdn} 를 kube-dns(${dnsSvc!.spec.clusterIP}) → CoreDNS Pod ${dnsPod.metadata.name}에 묻습니다.${dnsOk ? '' : ` 출발 Pod의 Egress NetworkPolicy가 UDP 53을 허용하지 않아 DNS가 막힙니다. Egress 정책을 쓸 때는 kube-dns로 가는 UDP/TCP 53을 따로 허용해야 합니다.`}`, source: 'derived', anchor: podKey(dnsPod), ok: dnsOk });
  } else {
    hops.push({ id: 'dns', title: 'DNS 질의', detail: `${fqdn} — kube-dns Service 또는 CoreDNS Pod를 찾지 못해 경로를 확인할 수 없습니다.`, source: 'derived', anchor: podKey(sp), ok: false });
  }
  if (!dnsOk) return out('dns-blocked', [], null, portInfo);

  const type = svc.spec?.type ?? 'ClusterIP';
  if (type === 'ExternalName') { hops.push({ id: 'answer', title: 'DNS 응답: CNAME', detail: `${fqdn} → ${svc.spec.externalName}. 클러스터 밖 이름이므로 kube-proxy를 거치지 않습니다.`, source: 'observed', anchor: podKey(sp), ok: true }); return out('external-name', [], null, portInfo); }
  const headless = svc.spec?.clusterIP === 'None';
  hops.push({ id: 'answer', title: headless ? 'DNS 응답: Pod IP 목록 (Headless)' : 'DNS 응답: ClusterIP', detail: headless ? 'Headless Service는 가상 IP가 없어 Ready Pod IP를 직접 돌려줍니다. 클라이언트가 그중 하나에 바로 연결합니다.' : `${svc.spec.clusterIP} — 어떤 NIC에도 없는 가상 IP입니다.`, source: 'observed', anchor: podKey(sp), ok: true });

  // 2. endpoints from EndpointSlices (observed), with policy verdicts (derived)
  const slices = (s.endpointslices ?? []).filter((e) => e.metadata.namespace === svc.metadata.namespace && e.metadata.labels?.['kubernetes.io/service-name'] === svc.metadata.name);
  const endpoints: TraceEndpoint[] = slices.flatMap((e) => (e.endpoints ?? []).map((ep: any) => {
    const dp = ep.targetRef?.kind === 'Pod' ? pods.find((p) => p.metadata.namespace === svc.metadata.namespace && p.metadata.name === ep.targetRef.name) : null;
    const tp = dp ? resolveTargetPort(port?.targetPort, dp, port?.port) : (e.ports ?? []).find((pp: any) => !port?.name || pp.name === port.name)?.port ?? null;
    return { pod: ep.targetRef?.name ?? ep.addresses[0], namespace: svc.metadata.namespace, ip: ep.addresses[0], node: ep.nodeName ?? dp?.spec?.nodeName ?? null, ready: ep.conditions?.ready !== false,
      sameNode: (ep.nodeName ?? dp?.spec?.nodeName) === srcNode, targetPort: tp, verdict: dp ? evaluateTraffic(pols, ctx.nsLabels, sp, dp, tp ?? undefined, portInfo?.protocol ?? 'TCP') : null };
  }));
  const ready = endpoints.filter((e) => e.ready);
  const svcAnchor = `svc:${svc.metadata.namespace}/${svc.metadata.name}`;
  if (!headless) {
    const mode = ctx.proxyPresent ? `kube-proxy (${ctx.proxyMode ?? '모드 미확인'})` : `kube-proxy 없음 — ${ctx.cni ?? 'CNI'}가 대신 처리하는 것으로 추정`;
    hops.push({ id: 'dnat', title: 'Service 규칙: DNAT', detail: ready.length ? `${srcNode ?? '출발 노드'}의 ${mode} 규칙이 ${svc.spec.clusterIP}:${port?.port ?? '?'} → Ready 엔드포인트 ${ready.length}개 중 하나(PodIP:targetPort)로 목적지를 바꿉니다. 응답은 conntrack이 되돌립니다.` : `Ready 엔드포인트가 0개라 규칙이 연결을 거부합니다(보통 "connection refused" 또는 timeout). selector, Pod readiness를 확인하세요.`, source: 'derived', anchor: svcAnchor, ok: ready.length > 0 });
  }
  if (!ready.length) { if (headless) hops.push({ id: 'dnat', title: 'Ready Pod 없음', detail: 'DNS가 돌려줄 Ready Pod IP가 없습니다.', source: 'derived', anchor: svcAnchor, ok: false }); return out('no-endpoints', endpoints, null, portInfo); }

  const pick = ready.find((e) => e.pod === opt.endpoint) ?? ready.find((e) => !e.verdict || e.verdict.allowed) ?? ready[0];
  const dp = pods.find((p) => p.metadata.namespace === pick.namespace && p.metadata.name === pick.pod);
  hops.push(pick.sameNode
    ? { id: 'net', title: '같은 노드 안에서 전달', detail: `대상 Pod도 ${srcNode}에 있어 노드 밖으로 나가지 않고 veth/브리지(또는 eBPF)로 바로 전달됩니다.`, source: 'concept', anchor: `node:${srcNode}`, ok: true }
    : { id: 'net', title: '노드 간 전달 (CNI)', detail: `${srcNode} (${nodeIp(srcNode)}) → ${pick.node} (${nodeIp(pick.node)}). ${ctx.cni ?? 'CNI'} 방식(라우팅·캡슐화·eBPF)에 따라 노드 사이를 건너며, 목적지는 NAT 없이 Pod IP ${pick.ip} 그대로입니다.`, source: 'concept', anchor: `node:${pick.node}`, ok: true });
  const v = pick.verdict;
  const denied = v && !v.allowed;
  hops.push({ id: 'policy', title: 'NetworkPolicy 검사', detail: !v ? '대상 Pod 정보를 찾지 못해 평가하지 못했습니다.' : `${v.egress.isolated ? `출발 Egress: ${v.egress.allowedBy.length ? `허용(${v.egress.allowedBy.join(', ')})` : '허용 규칙 없음 → 차단'}` : '출발 Pod Egress 격리 없음'} · ${v.ingress.isolated ? `대상 Ingress: ${v.ingress.allowedBy.length ? `허용(${v.ingress.allowedBy.join(', ')})` : '허용 규칙 없음 → 차단'}` : '대상 Pod Ingress 격리 없음'}. 실제 적용은 CNI(${ctx.cni ?? '미확인'})가 지원할 때만입니다.`, source: 'derived', anchor: `pod:${pick.namespace}/${pick.pod}`, ok: !denied });
  if (denied) return out('policy-denied', endpoints, pick.pod, portInfo);
  const declared = (dp?.spec?.containers ?? []).some((c: any) => (c.ports ?? []).some((p: any) => p.containerPort === pick.targetPort));
  hops.push({ id: 'arrive', title: '대상 Pod 도착', detail: `${pick.pod} ${pick.ip}:${pick.targetPort ?? '?'}${port && typeof port.targetPort === 'string' ? ` (targetPort 이름 "${port.targetPort}" → ${pick.targetPort})` : ''}. ${declared ? '컨테이너가 이 포트를 선언했습니다.' : 'containerPort 선언에는 없습니다(선언 없이도 listen할 수 있으므로 앱 설정 확인 필요).'}`, source: pick.targetPort ? 'observed' : 'derived', anchor: `pod:${pick.namespace}/${pick.pod}`, ok: pick.targetPort !== null });
  return out('ok', endpoints, pick.pod, portInfo);
}

/** Which role a Pod plays in the cluster picture (derived from labels/names/namespace). */
export type PodRole = 'control-plane' | 'node-agent' | 'cni' | 'dns' | 'addon' | 'workload';
const CP = ['kube-apiserver', 'etcd', 'kube-scheduler', 'kube-controller-manager', 'cloud-controller-manager'];
const CNI_RE = /^(calico|cilium|flannel|kube-flannel|weave|canal|antrea|kube-router|kindnet|aws-node|azure-cni|ovnkube)/;
export function podRole(p: any): PodRole {
  const ns = p.metadata.namespace; const l = p.metadata.labels ?? {}; const n = p.metadata.name;
  const comp = l.component ?? '';
  if (CP.includes(comp) || CP.some((c) => n.startsWith(c + '-'))) return 'control-plane';
  if (l['k8s-app'] === 'kube-proxy' || n.startsWith('kube-proxy-')) return 'node-agent';
  if (CNI_RE.test(n) || CNI_RE.test(l['k8s-app'] ?? '') || CNI_RE.test(l['app.kubernetes.io/name'] ?? '')) return 'cni';
  if (l['k8s-app'] === 'kube-dns' || n.startsWith('coredns-')) return 'dns';
  if (/^kube-|-system$/.test(ns)) return 'addon';
  return 'workload';
}
