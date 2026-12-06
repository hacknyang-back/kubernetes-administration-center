// Node / Pod / Service network layers from real objects. Each value carries its source.
// Service VIPs are virtual (kube-proxy/CNI rules), never drawn as NICs.
// https://kubernetes.io/docs/concepts/services-networking/
import { podView } from './podstatus.ts';
import { policiesFor } from './netpol.ts';
import { nodeRoles } from './cluster.ts';
import { podRole } from './trace.ts';

export type Sourced<T> = { value: T; source: 'observed' | 'derived' | 'unknown'; from: string };
const obs = <T>(value: T, from: string): Sourced<T> => ({ value, source: 'observed', from });
const der = <T>(value: T, from: string): Sourced<T> => ({ value, source: 'derived', from });

function prefix24(ip: string) { return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') + '::/64' : ip.split('.').slice(0, 3).join('.') + '.0/24'; }

export function buildNetwork(s: Record<string, any[]>, opt: { clusterDomain?: string | null; serviceCIDRs?: string[] | null } = {}) {
  const pods = s.pods ?? []; const nodes = s.nodes ?? []; const policies = s.networkpolicies ?? [];
  const domain = opt.clusterDomain ?? null;

  const nodeLayer = nodes.map((n) => {
    const addr = (t: string) => (n.status?.addresses ?? []).filter((a: any) => a.type === t).map((a: any) => a.address);
    const onNode = pods.filter((p) => p.spec?.nodeName === n.metadata.name && !p.spec?.hostNetwork && p.status?.podIP);
    const ranges = [...new Set(onNode.flatMap((p) => (p.status.podIPs ?? [{ ip: p.status.podIP }]).map((x: any) => prefix24(x.ip))))];
    const ready = (n.status?.conditions ?? []).find((c: any) => c.type === 'Ready')?.status === 'True';
    return {
      name: n.metadata.name, roles: nodeRoles(n), ready,
      internalIP: obs(addr('InternalIP'), 'node.status.addresses'), externalIP: obs(addr('ExternalIP'), 'node.status.addresses'), hostname: obs(addr('Hostname'), 'node.status.addresses'),
      podCIDRs: n.spec?.podCIDRs?.length ? obs(n.spec.podCIDRs as string[], 'node.spec.podCIDRs') : { value: [] as string[], source: 'unknown' as const, from: 'node.spec.podCIDRs 비어 있음 (CNI IPAM이 별도 관리할 수 있음)' },
      observedPodRanges: der(ranges, '이 노드의 Pod IP 분포로 계산한 대역(실제 할당 단위와 다를 수 있음)'),
      podCount: pods.filter((p) => p.spec?.nodeName === n.metadata.name).length,
    };
  });

  const podLayer = pods.map((p) => {
    const v = podView(p); const pol = policiesFor(p, policies);
    return {
      name: p.metadata.name, namespace: p.metadata.namespace, node: p.spec?.nodeName ?? null, status: v.status, health: v.health, role: podRole(p),
      owner: p.metadata.ownerReferences?.[0] ? `${p.metadata.ownerReferences[0].kind}/${p.metadata.ownerReferences[0].name}` : null, restarts: v.restarts,
      ips: obs((p.status?.podIPs ?? (p.status?.podIP ? [{ ip: p.status.podIP }] : [])).map((x: any) => x.ip) as string[], 'pod.status.podIPs'),
      hostNetwork: !!p.spec?.hostNetwork, // shares the node's network namespace & IP
      policies: der(pol.policies.map((x) => x.metadata.name), 'NetworkPolicy podSelector 매칭'),
      ingressIsolated: pol.ingressIsolated, egressIsolated: pol.egressIsolated,
    };
  });

  const slices = s.endpointslices ?? [];
  const serviceLayer = (s.services ?? []).map((svc) => {
    const sp = svc.spec ?? {}; const ns = svc.metadata.namespace; const name = svc.metadata.name;
    const headless = sp.clusterIP === 'None';
    const mine = slices.filter((e) => e.metadata.namespace === ns && e.metadata.labels?.['kubernetes.io/service-name'] === name);
    const endpoints = mine.flatMap((e) => (e.endpoints ?? []).map((ep: any) => ({
      addresses: ep.addresses, pod: ep.targetRef?.kind === 'Pod' ? ep.targetRef.name : null, node: ep.nodeName ?? null, zone: ep.zone ?? null,
      ready: ep.conditions?.ready !== false, serving: ep.conditions?.serving !== false, terminating: !!ep.conditions?.terminating,
      ports: (e.ports ?? []).map((pp: any) => `${pp.name ? pp.name + ':' : ''}${pp.port}/${pp.protocol ?? 'TCP'}`), addressType: e.addressType,
    })));
    const lb = (svc.status?.loadBalancer?.ingress ?? []).map((i: any) => i.ip ?? i.hostname);
    return {
      name, namespace: ns, type: headless ? 'Headless' : sp.type ?? 'ClusterIP', specType: sp.type ?? 'ClusterIP',
      clusterIPs: obs((sp.clusterIPs ?? (sp.clusterIP ? [sp.clusterIP] : [])).filter((x: string) => x !== 'None') as string[], 'service.spec.clusterIPs'),
      ipFamilies: sp.ipFamilies ?? [], ipFamilyPolicy: sp.ipFamilyPolicy ?? null,
      ports: (sp.ports ?? []).map((p: any) => ({ name: p.name, port: p.port, targetPort: p.targetPort, nodePort: p.nodePort, protocol: p.protocol ?? 'TCP' })),
      externalName: sp.externalName ?? null, externalIPs: sp.externalIPs ?? [],
      loadBalancer: sp.type === 'LoadBalancer' ? (lb.length ? obs(lb as string[], 'service.status.loadBalancer.ingress') : der([] as string[], '외부 주소 미할당 — LoadBalancer 구현체(클라우드 컨트롤러, MetalLB 등)가 없거나 처리 중')) : null,
      selector: sp.selector ?? null,
      dns: der(domain ? `${name}.${ns}.svc.${domain}` : `${name}.${ns}.svc.<cluster-domain 미확인>`, domain ? 'CoreDNS 설정에서 감지한 cluster domain으로 조합' : 'cluster domain 미확인'),
      podDns: headless && domain ? der(endpoints.filter((e) => e.pod).map((e) => `${e.pod}.${name}.${ns}.svc.${domain}`), 'Headless Service: hostname/subdomain이 설정된 Pod만 레코드를 가짐 (StatefulSet Pod 등)') : null,
      endpoints, slices: mine.map((e) => e.metadata.name),
      readyCount: der(endpoints.filter((e) => e.ready).length, 'EndpointSlice conditions.ready 집계'),
    };
  });

  return { domain, serviceCIDRs: opt.serviceCIDRs ?? null, nodes: nodeLayer, pods: podLayer, services: serviceLayer };
}

/** Conceptual access path for a Service (education diagram, NOT an observed packet path). */
export function accessPath(svc: ReturnType<typeof buildNetwork>['services'][number]) {
  const steps: { label: string; detail: string }[] = [];
  if (svc.specType === 'ExternalName') return [{ label: 'DNS CNAME', detail: `${svc.dns.value} → ${svc.externalName} (프록시 없음, DNS만)` }];
  if (svc.specType === 'LoadBalancer') steps.push({ label: '외부 클라이언트 → LB', detail: svc.loadBalancer?.value.length ? svc.loadBalancer.value.join(', ') : '외부 주소 미할당' });
  if (svc.specType === 'LoadBalancer' || svc.specType === 'NodePort') steps.push({ label: 'NodeIP:NodePort', detail: svc.ports.filter((p) => p.nodePort).map((p) => `<모든 노드 IP>:${p.nodePort}`).join(', ') || '—' });
  if (svc.type !== 'Headless') steps.push({ label: 'Service VIP (가상 IP)', detail: `${svc.clusterIPs.value.join(', ')} — kube-proxy/CNI 규칙으로만 존재` });
  else steps.push({ label: 'DNS (Headless)', detail: `${svc.dns.value} → Pod IP 직접 반환` });
  steps.push({ label: 'EndpointSlice', detail: `${svc.readyCount.value}/${svc.endpoints.length} ready` });
  steps.push({ label: 'Pod IP:targetPort', detail: svc.endpoints.map((e) => e.addresses.join(',')).join(' · ') || '엔드포인트 없음' });
  return steps;
}
