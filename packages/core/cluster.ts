// Cluster component detection + read-only readiness checks. Nothing is assumed:
// every result carries its evidence and whether it is observed or inferred.
import { parseQuantity } from './podstatus.ts';

export type Check = { id: string; area: string; title: string; status: 'ok' | 'warn' | 'err' | 'unknown'; detail: string; evidence?: string; source: 'observed' | 'derived'; doc?: string };

const CNI: { re: RegExp; name: string; policy: 'yes' | 'no' | 'unknown' }[] = [
  { re: /^canal$/, name: 'Canal (Calico+Flannel)', policy: 'yes' },
  { re: /^calico-node$/, name: 'Calico', policy: 'yes' },
  { re: /^cilium$/, name: 'Cilium', policy: 'yes' },
  { re: /^antrea-agent$/, name: 'Antrea', policy: 'yes' },
  { re: /^weave-net$/, name: 'Weave Net', policy: 'yes' },
  { re: /^kube-router$/, name: 'kube-router', policy: 'yes' },
  { re: /^kube-ovn-cni$/, name: 'Kube-OVN', policy: 'yes' },
  { re: /flannel/, name: 'Flannel', policy: 'no' },
  { re: /^aws-node$/, name: 'Amazon VPC CNI', policy: 'unknown' },
  { re: /^kindnet$/, name: 'kindnet', policy: 'unknown' },
];

export function detectCni(daemonsets: any[]) {
  const hits = CNI.map((c) => ({ c, ds: daemonsets.find((d) => c.re.test(d.metadata.name)) })).filter((x) => x.ds);
  if (!hits.length) return { name: null as string | null, policy: 'unknown' as const, evidence: 'CNI로 알려진 DaemonSet을 찾지 못했습니다.', source: 'derived' as const };
  const top = hits[0];
  return { name: top.c.name, policy: top.c.policy, evidence: `DaemonSet ${top.ds.metadata.namespace}/${top.ds.metadata.name}`, source: 'derived' as const };
}

/** kube-proxy presence + mode from its ConfigMap (kubeadm layout). Empty mode = platform default (iptables on Linux). */
export function detectKubeProxy(daemonsets: any[], configmaps: any[], ciliumCm?: any) {
  const ds = daemonsets.find((d) => d.metadata.name === 'kube-proxy' && d.metadata.namespace === 'kube-system');
  const cm = configmaps.find((c) => c.metadata.name === 'kube-proxy' && c.metadata.namespace === 'kube-system');
  const kpr = ciliumCm?.data?.['kube-proxy-replacement'];
  if (!ds) return { present: false, mode: null as string | null, evidence: kpr && kpr !== 'false' ? `kube-proxy DaemonSet 없음 · cilium-config kube-proxy-replacement=${kpr}` : 'kube-system에 kube-proxy DaemonSet 없음 (CNI가 대체했거나 다른 방식으로 실행 중일 수 있음)', source: 'derived' as const };
  const conf = cm?.data?.['config.conf'] ?? '';
  const m = /^\s*mode:\s*"?([a-z]*)"?\s*$/m.exec(conf);
  const mode = m ? (m[1] || 'iptables (기본값)') : null;
  return { present: true, mode, evidence: cm ? 'ConfigMap kube-system/kube-proxy config.conf' : 'kube-proxy ConfigMap을 읽지 못해 모드 미확인', source: cm ? 'observed' as const : 'derived' as const };
}

/** Cluster domain from CoreDNS Corefile `kubernetes <zone> ...`. */
export function detectClusterDomain(configmaps: any[]): { domain: string | null; evidence: string } {
  const cm = configmaps.find((c) => c.metadata.namespace === 'kube-system' && c.metadata.name === 'coredns');
  const m = cm ? /^\s*kubernetes\s+(\S+)/m.exec(cm.data?.Corefile ?? '') : null;
  return m ? { domain: m[1], evidence: 'ConfigMap kube-system/coredns Corefile' } : { domain: null, evidence: 'CoreDNS 설정에서 확인하지 못함 → 미확인' };
}

export function nodeRoles(n: any): string[] {
  const roles = Object.keys(n.metadata?.labels ?? {}).filter((k) => k.startsWith('node-role.kubernetes.io/')).map((k) => k.slice('node-role.kubernetes.io/'.length) || 'role');
  return roles.length ? roles : [];
}
export const isControlPlane = (n: any) => nodeRoles(n).includes('control-plane') || (n.spec?.taints ?? []).some((t: any) => t.key === 'node-role.kubernetes.io/control-plane');

export function minor(v: string | undefined): number | null {
  const m = /^v?(\d+)\.(\d+)/.exec(v ?? '');
  return m ? +m[2] : null;
}

/** kubelet may be up to 3 minors older than kube-apiserver and never newer.
 *  https://kubernetes.io/releases/version-skew-policy/ */
export function kubeletSkew(server: string, kubelet: string): 'ok' | 'too_old' | 'newer' | 'unknown' {
  const s = minor(server), k = minor(kubelet);
  if (s === null || k === null) return 'unknown';
  if (k > s) return 'newer';
  return s - k > 3 ? 'too_old' : 'ok';
}

export type ClusterInput = {
  version?: any; nodes: any[]; daemonsets: any[]; deployments: any[]; configmaps: any[]; pods: any[]; services: any[]; leases: any[];
  groups: { name: string; versions: string[] }[]; storageclasses?: any[] | null; ingressclasses?: any[] | null; gatewayclasses?: any[] | null;
  servicecidrs?: any[] | null; readyz?: string | null; metricsOk?: boolean | null;
};

export function analyzeCluster(i: ClusterInput) {
  const sv = i.version?.gitVersion;
  const cni = detectCni(i.daemonsets);
  const ciliumCm = i.configmaps.find((c) => c.metadata.name === 'cilium-config');
  const kubeProxy = detectKubeProxy(i.daemonsets, i.configmaps, ciliumCm);
  const domain = detectClusterDomain(i.configmaps);
  const dnsDeploy = i.deployments.find((d) => d.metadata.namespace === 'kube-system' && /^(coredns|kube-dns)$/.test(d.metadata.name));
  const dnsSvc = i.services.find((s) => s.metadata.namespace === 'kube-system' && s.metadata.name === 'kube-dns');
  const metricsGroup = i.groups.find((g) => g.name === 'metrics.k8s.io');
  const metricsVersion = metricsGroup ? (metricsGroup.versions.includes('v1') ? 'v1' : metricsGroup.versions[0]) : null;
  const gatewayInstalled = i.groups.some((g) => g.name === 'gateway.networking.k8s.io');
  const defaultSc = (i.storageclasses ?? []).filter((s) => s.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true');

  // Control plane: kubeadm static pods (mirror pods) + leader-election Leases. Managed clusters → not observable.
  const cpComponents = ['kube-apiserver', 'kube-controller-manager', 'kube-scheduler', 'etcd'].map((c) => {
    const pod = i.pods.find((p) => p.metadata.namespace === 'kube-system' && (p.metadata.labels?.component === c || p.metadata.name.startsWith(`${c}-`)));
    const lease = i.leases.find((l) => l.metadata.namespace === 'kube-system' && l.metadata.name === c);
    const ready = pod ? (pod.status?.conditions ?? []).some((x: any) => x.type === 'Ready' && x.status === 'True') : null;
    return { component: c, pod: pod?.metadata.name ?? null, node: pod?.spec?.nodeName ?? null, ready, leaseHolder: lease?.spec?.holderIdentity ?? null, leaseRenew: lease?.spec?.renewTime ?? null, observable: !!pod || !!lease };
  });
  const readyzChecks = (i.readyz ?? '').split('\n').map((l) => /^\[([+-])\](\S+)\s+(.*)$/.exec(l.trim())).filter(Boolean).map((m) => ({ name: m![2], ok: m![1] === '+', detail: m![3] }));

  const nodes = i.nodes.map((n) => {
    const conds = Object.fromEntries((n.status?.conditions ?? []).map((c: any) => [c.type, c]));
    const kv = n.status?.nodeInfo?.kubeletVersion;
    return {
      name: n.metadata.name, roles: nodeRoles(n), controlPlane: isControlPlane(n), ready: conds.Ready?.status === 'True', unschedulable: !!n.spec?.unschedulable,
      pressure: ['MemoryPressure', 'DiskPressure', 'PIDPressure', 'NetworkUnavailable'].filter((t) => conds[t]?.status === 'True'),
      kubelet: kv, skew: sv && kv ? kubeletSkew(sv, kv) : 'unknown', runtime: n.status?.nodeInfo?.containerRuntimeVersion, os: n.status?.nodeInfo?.osImage, kernel: n.status?.nodeInfo?.kernelVersion,
      cpu: parseQuantity(n.status?.allocatable?.cpu), memory: parseQuantity(n.status?.allocatable?.memory),
    };
  });

  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);
  add({ id: 'api', area: 'Control Plane', title: 'API Server 준비 상태 (/readyz)', source: 'observed', doc: 'k8s-health',
    status: i.readyz == null ? 'unknown' : readyzChecks.every((c) => c.ok) ? 'ok' : 'err',
    detail: i.readyz == null ? '/readyz 조회 권한이 없거나 응답이 없습니다.' : `${readyzChecks.filter((c) => c.ok).length}/${readyzChecks.length} 항목 통과`,
    evidence: readyzChecks.filter((c) => !c.ok).map((c) => c.name).join(', ') || undefined });
  const cpVisible = cpComponents.some((c) => c.observable);
  add({ id: 'cp', area: 'Control Plane', title: 'Control Plane 구성 요소', source: 'observed', doc: 'k8s-components',
    status: !cpVisible ? 'unknown' : cpComponents.every((c) => !c.pod || c.ready) ? 'ok' : 'err',
    detail: !cpVisible ? '관찰 불가 — 관리형 클러스터이거나 static Pod/Lease가 보이지 않습니다.' : cpComponents.map((c) => `${c.component}: ${c.pod ? (c.ready ? 'Ready' : 'NotReady') : c.leaseHolder ? 'Lease만 확인' : '관찰 불가'}`).join(' · ') });
  const notReady = nodes.filter((n) => !n.ready);
  add({ id: 'nodes', area: 'Nodes', title: '노드 Ready', source: 'observed', doc: 'k8s-nodes', status: !nodes.length ? 'err' : notReady.length ? 'err' : 'ok',
    detail: `${nodes.length - notReady.length}/${nodes.length} Ready · Control Plane ${nodes.filter((n) => n.controlPlane).length} · 그 외 ${nodes.filter((n) => !n.controlPlane).length}`, evidence: notReady.map((n) => n.name).join(', ') || undefined });
  const pressured = nodes.filter((n) => n.pressure.length);
  add({ id: 'pressure', area: 'Nodes', title: '노드 자원 압박 조건', source: 'observed', doc: 'k8s-node-pressure', status: pressured.length ? 'warn' : 'ok',
    detail: pressured.length ? pressured.map((n) => `${n.name}: ${n.pressure.join(', ')}`).join(' · ') : 'MemoryPressure/DiskPressure/PIDPressure/NetworkUnavailable 없음' });
  const skewBad = nodes.filter((n) => n.skew === 'too_old' || n.skew === 'newer');
  add({ id: 'skew', area: 'Nodes', title: '버전 차이 (kube-apiserver ↔ kubelet)', source: 'derived', doc: 'k8s-skew', status: skewBad.length ? 'warn' : sv ? 'ok' : 'unknown',
    detail: `API Server ${sv ?? '미확인'} · kubelet ${[...new Set(nodes.map((n) => n.kubelet))].join(', ')}`, evidence: skewBad.map((n) => `${n.name}(${n.kubelet}): ${n.skew === 'newer' ? 'kubelet이 더 최신' : '3개 마이너 초과 차이'}`).join(', ') || undefined });
  add({ id: 'cni', area: 'Network', title: 'CNI 플러그인 (추정)', source: 'derived', doc: 'k8s-network-plugins', status: cni.name ? 'ok' : 'warn',
    detail: cni.name ? `${cni.name} — ${cni.evidence}` : cni.evidence });
  add({ id: 'netpol', area: 'Network', title: 'NetworkPolicy 적용 가능 여부 (추정)', source: 'derived', doc: 'k8s-netpol',
    status: cni.policy === 'yes' ? 'ok' : cni.policy === 'no' ? 'warn' : 'unknown',
    detail: cni.policy === 'yes' ? `${cni.name}은(는) NetworkPolicy를 지원하는 것으로 알려져 있습니다. 실제 적용은 연결성 검사로 확인하세요.` : cni.policy === 'no' ? `${cni.name} 단독은 NetworkPolicy를 적용하지 않습니다. 정책을 작성해도 트래픽이 차단되지 않을 수 있습니다.` : '정책 적용 여부 미확인' });
  add({ id: 'kube-proxy', area: 'Network', title: 'kube-proxy', source: kubeProxy.source, doc: 'k8s-kube-proxy', status: kubeProxy.present ? 'ok' : 'unknown',
    detail: kubeProxy.present ? `모드: ${kubeProxy.mode ?? '미확인'}${kubeProxy.mode === 'ipvs' ? ' — ipvs 모드는 v1.35에서 폐기(deprecated)되었습니다.' : ''}` : kubeProxy.evidence, evidence: kubeProxy.present ? kubeProxy.evidence : undefined });
  if (kubeProxy.mode === 'ipvs') checks[checks.length - 1].status = 'warn';
  const dnsReady = dnsDeploy ? (dnsDeploy.status?.readyReplicas ?? 0) > 0 : false;
  add({ id: 'dns', area: 'Network', title: '클러스터 DNS', source: 'observed', doc: 'k8s-dns', status: !dnsDeploy ? 'err' : dnsReady ? 'ok' : 'err',
    detail: dnsDeploy ? `${dnsDeploy.metadata.name} ${dnsDeploy.status?.readyReplicas ?? 0}/${dnsDeploy.spec?.replicas ?? 0} Ready · Service ${dnsSvc ? `kube-dns ${dnsSvc.spec?.clusterIP}` : '없음'} · 도메인 ${domain.domain ?? '미확인'}` : 'kube-system에서 coredns/kube-dns Deployment를 찾지 못함' });
  add({ id: 'servicecidr', area: 'Network', title: 'Service CIDR', source: i.servicecidrs ? 'observed' : 'derived', doc: 'k8s-servicecidr', status: i.servicecidrs?.length ? 'ok' : 'unknown',
    detail: i.servicecidrs?.length ? i.servicecidrs.map((c) => `${c.metadata.name}: ${(c.spec?.cidrs ?? []).join(', ')}`).join(' · ') : 'ServiceCIDR API로 조회하지 못함 → 미확인' });
  add({ id: 'metrics', area: 'Add-ons', title: 'Metrics API', source: 'observed', doc: 'k8s-metrics', status: metricsVersion && i.metricsOk !== false ? 'ok' : 'warn',
    detail: !metricsVersion ? 'metrics.k8s.io 미설치 — 사용량(kubectl top, HPA CPU/메모리)을 쓸 수 없습니다. metrics-server 등 구현체 설치가 필요합니다.' : i.metricsOk === false ? `metrics.k8s.io/${metricsVersion}가 등록되어 있지만 응답하지 않습니다.` : `metrics.k8s.io/${metricsVersion} 사용 가능` });
  add({ id: 'storage', area: 'Storage', title: 'StorageClass', source: 'observed', doc: 'k8s-storageclass', status: i.storageclasses == null ? 'unknown' : !i.storageclasses.length ? 'warn' : defaultSc.length === 1 ? 'ok' : 'warn',
    detail: i.storageclasses == null ? '조회 권한 없음' : !i.storageclasses.length ? 'StorageClass 없음 — 동적 프로비저닝 불가. storageClassName 없는 PVC는 Pending으로 남습니다.' : `${i.storageclasses.map((s) => `${s.metadata.name}(${s.provisioner}${defaultSc.includes(s) ? ', 기본' : ''})`).join(', ')}${defaultSc.length === 0 ? ' — 기본 StorageClass 없음' : defaultSc.length > 1 ? ' — 기본 StorageClass가 여러 개' : ''}` });
  add({ id: 'ingress', area: 'Add-ons', title: 'Ingress 컨트롤러 (IngressClass)', source: 'observed', doc: 'k8s-ingress-controllers', status: i.ingressclasses == null ? 'unknown' : i.ingressclasses.length ? 'ok' : 'warn',
    detail: i.ingressclasses == null ? '조회 권한 없음' : i.ingressclasses.length ? i.ingressclasses.map((c) => `${c.metadata.name} → ${c.spec?.controller}`).join(', ') : 'IngressClass 없음 — Ingress 객체를 만들어도 처리할 컨트롤러가 없을 수 있습니다.' });
  add({ id: 'gateway', area: 'Add-ons', title: 'Gateway API', source: 'observed', doc: 'k8s-gateway', status: gatewayInstalled ? ((i.gatewayclasses ?? []).length ? 'ok' : 'warn') : 'unknown',
    detail: !gatewayInstalled ? '미설치 — gateway.networking.k8s.io CRD가 없습니다. Gateway API는 별도 설치하는 API입니다.' : (i.gatewayclasses ?? []).length ? `GatewayClass: ${(i.gatewayclasses ?? []).map((c) => `${c.metadata.name} → ${c.spec?.controllerName}`).join(', ')}` : 'CRD는 있지만 GatewayClass가 없습니다 (구현체 미설치 가능성).' });

  return { serverVersion: sv ?? null, cni, kubeProxy, clusterDomain: domain, metricsVersion, gatewayInstalled, controlPlane: cpComponents, readyz: readyzChecks, nodes, checks };
}
