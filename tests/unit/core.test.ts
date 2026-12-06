import { describe, it, expect } from 'vitest';
import { sampleCluster } from '../fixtures/sample-cluster.ts';
import { podView, parseQuantity } from '../../packages/core/podstatus.ts';
import { matchSelector, matchMap } from '../../packages/core/selector.ts';
import { buildGraph, neighborhood, nid } from '../../packages/core/graph.ts';
import { diagnose, schedulingCauses } from '../../packages/core/diagnose.ts';
import { normalizeEvent } from '../../packages/core/events.ts';
import { analyzeCluster, kubeletSkew, detectCni } from '../../packages/core/cluster.ts';
import { buildNetwork, accessPath } from '../../packages/core/network.ts';
import { evaluateTraffic, ipInCidr } from '../../packages/core/netpol.ts';
import { planDrain, rollbackPatch, daemonSetPlacement, tolerates } from '../../packages/core/ops.ts';
import { parseWarnings } from '../../apps/server/lib/kube.ts';

const c = sampleCluster(); const s = c.objects;
const P = (name: string) => s.pods.find((p) => p.metadata.name === name)!;

describe('podView (kubectl STATUS semantics)', () => {
  it('reports waiting reasons, restarts, ready count', () => {
    expect(podView(P('api-7c9d8b6f5-h2j4k')).status).toBe('ImagePullBackOff');
    const crash = podView(P('worker-9f8e7d6c5-p5l6m'));
    expect(crash.status).toBe('CrashLoopBackOff'); expect(crash.restarts).toBe(7); expect(crash.health).toBe('err');
    expect(podView(P('web-6d4cf56db6-k7x2p'))).toMatchObject({ status: 'Running', ready: '1/1', health: 'ok' });
    expect(podView(P('big-request')).status).toBe('Pending');
  });
  it('distinguishes init / sidecar / ephemeral containers', () => {
    const p = { metadata: { name: 'x' }, spec: { initContainers: [{ name: 'init', image: 'a' }, { name: 'proxy', image: 'b', restartPolicy: 'Always' }], containers: [{ name: 'app', image: 'c' }], ephemeralContainers: [{ name: 'dbg', image: 'd' }] },
      status: { phase: 'Pending', initContainerStatuses: [{ name: 'init', state: { terminated: { exitCode: 0, reason: 'Completed' } } }, { name: 'proxy', started: false, state: { waiting: { reason: 'PodInitializing' } } }] } };
    const v = podView(p);
    expect(v.containers.map((x) => x.type)).toEqual(['init', 'sidecar', 'app', 'ephemeral']);
    expect(v.status).toBe('Init:1/2');
  });
  it('Init:CrashLoopBackOff and Terminating', () => {
    const p = { metadata: { name: 'x', deletionTimestamp: 'now' }, spec: { containers: [{ name: 'a' }] }, status: { phase: 'Running' } };
    expect(podView(p).status).toBe('Terminating');
    const q = { metadata: { name: 'y' }, spec: { initContainers: [{ name: 'i' }], containers: [{ name: 'a' }] }, status: { phase: 'Pending', initContainerStatuses: [{ name: 'i', state: { waiting: { reason: 'CrashLoopBackOff' } } }] } };
    expect(podView(q).status).toBe('Init:CrashLoopBackOff');
  });
  it('parses quantities', () => {
    expect(parseQuantity('100m')).toBeCloseTo(0.1); expect(parseQuantity('64Mi')).toBe(64 * 2 ** 20); expect(parseQuantity('2')).toBe(2); expect(parseQuantity('1G')).toBe(1e9);
  });
});

describe('selectors', () => {
  it('matchLabels + expressions; null selects nothing, {} selects all', () => {
    expect(matchSelector({ matchLabels: { a: '1' }, matchExpressions: [{ key: 'b', operator: 'In', values: ['x'] }] }, { a: '1', b: 'x' })).toBe(true);
    expect(matchSelector({ matchExpressions: [{ key: 'b', operator: 'DoesNotExist' }] }, { b: 'x' })).toBe(false);
    expect(matchSelector(null, { a: '1' })).toBe(false); expect(matchSelector({}, { a: '1' })).toBe(true);
    expect(matchMap({}, { a: '1' })).toBe(false);
  });
});

describe('relation graph', () => {
  const g = buildGraph(s);
  const has = (from: string, to: string, rel?: string) => g.edges.some((e) => e.from === from && e.to === to && (!rel || e.rel === rel));
  it('Deployment → ReplicaSet → Pod → Node from ownerReferences / nodeName', () => {
    expect(has(nid('Deployment', 'kac-demo', 'web'), nid('ReplicaSet', 'kac-demo', 'web-6d4cf56db6'), 'controls')).toBe(true);
    expect(has(nid('ReplicaSet', 'kac-demo', 'web-6d4cf56db6'), nid('Pod', 'kac-demo', 'web-6d4cf56db6-k7x2p'))).toBe(true);
    expect(has(nid('Pod', 'kac-demo', 'web-6d4cf56db6-k7x2p'), nid('Node', undefined, 'worker-1'), 'scheduled on')).toBe(true);
  });
  it('Service → EndpointSlice → Pod with endpoint conditions', () => {
    const e = g.edges.find((x) => x.to === nid('Pod', 'kac-demo', 'api-7c9d8b6f5-h2j4k') && x.rel === 'targets')!;
    expect(e.source).toBe('observed'); expect(e.note).toContain('not ready');
  });
  it('StatefulSet → Pod → PVC → PV → StorageClass and governing Service', () => {
    expect(has(nid('Pod', 'kac-demo', 'db-0'), nid('PersistentVolumeClaim', 'kac-demo', 'data-db-0'))).toBe(true);
    expect(has(nid('PersistentVolumeClaim', 'kac-demo', 'data-db-0'), nid('PersistentVolume', undefined, 'pvc-3f1e2d'), 'bound to')).toBe(true);
    expect(has(nid('PersistentVolume', undefined, 'pvc-3f1e2d'), nid('StorageClass', undefined, 'local-path'))).toBe(true);
    expect(has(nid('Service', 'kac-demo', 'db'), nid('StatefulSet', 'kac-demo', 'db'), 'governs')).toBe(true);
  });
  it('missing references become missing nodes (ConfigMap, Ingress backend)', () => {
    expect(g.nodes.find((n) => n.id === nid('ConfigMap', 'kac-demo', 'app-config'))?.missing).toBe(true);
    expect(g.nodes.find((n) => n.id === nid('Service', 'kac-demo', 'web'))?.missing).toBeUndefined();
    expect(has(nid('Ingress', 'kac-demo', 'web'), nid('Service', 'kac-demo', 'api'))).toBe(true);
  });
  it('derived edges are labelled derived (PDB, NetworkPolicy)', () => {
    const e = g.edges.find((x) => x.from === nid('PodDisruptionBudget', 'kac-demo', 'web-pdb'))!;
    expect(e.source).toBe('derived');
  });
  it('neighborhood walks up and down', () => {
    const sub = neighborhood(g, nid('Pod', 'kac-demo', 'web-6d4cf56db6-k7x2p'), 2);
    const ids = sub.nodes.map((n) => n.id);
    expect(ids).toContain(nid('Deployment', 'kac-demo', 'web')); expect(ids).toContain(nid('Service', 'kac-demo', 'web'));
  });
});

describe('diagnosis rules', () => {
  const events = s.events.map(normalizeEvent);
  const f = diagnose({ s, events, cni: { name: 'Calico', policy: 'yes' } });
  const find = (rule: string, name?: string) => f.find((x) => x.rule === rule && (!name || x.resource.name === name));
  it('image pull: confirmed with sub-cause from event text', () => {
    const x = find('image-pull')!; expect(x.certainty).toBe('confirmed'); expect(x.summary).toContain('레지스트리에 없음');
    expect(x.evidence.some((e) => e.type === 'event' && e.text.includes('manifest unknown'))).toBe(true);
  });
  it('crashloop with exit code meaning; OOM reported separately', () => {
    expect(find('crashloop')!.summary).toContain('exit 1');
    expect(find('crashloop', 'mem-hog')).toBeUndefined();
    expect(find('oom', 'mem-hog')!.summary).toContain('64Mi');
  });
  it('unschedulable parses scheduler message into causes', () => {
    const x = find('pod-unschedulable', 'big-request')!;
    expect(x.summary).toContain('자원 부족'); expect(x.summary).toContain('taint');
    expect(find('requests-exceed', 'big-request')).toBeTruthy();
    expect(schedulingCauses('0/3 nodes are available: 3 node(s) didn\'t match Pod\'s node affinity/selector.')[0].cause).toContain('affinity');
  });
  it('missing configmap, selector mismatch, not-ready endpoints, rollout stuck', () => {
    expect(find('config-error', 'config-missing')!.summary).toContain('app-config');
    expect(find('missing-ref', 'config-missing')).toBeUndefined(); // not double-reported
    expect(find('service-selector', 'backend')!.certainty).toBe('confirmed');
    expect(find('service-notready', 'api')).toBeTruthy();
    expect(find('rollout-stuck', 'api')).toBeTruthy();
    expect(find('service-selector', 'web')).toBeUndefined();
  });
  it('PVC: missing StorageClass is an error, WaitForFirstConsumer is info (normal)', () => {
    expect(find('pvc-sc-missing', 'fast-data')!.severity).toBe('err');
    const w = find('pvc-wffc', 'later-data')!; expect(w.severity).toBe('info'); expect(w.summary).toContain('오류가 아닙니다');
  });
  it('NetworkPolicy deny-all flagged as possible, mentions DNS on egress', () => {
    const x = find('netpol-deny', 'locked')!; expect(x.certainty).toBe('possible'); expect(x.summary).toContain('DNS');
  });
  it('no event → states the event TTL limitation', () => {
    const p = structuredClone(P('web-6d4cf56db6-k7x2p')); p.metadata.name = 'np'; p.status.containerStatuses[0].ready = false;
    const r = diagnose({ s: { pods: [p] }, events: [] }, ['readiness']);
    expect(r[0].evidence.some((e) => e.text.includes('event-ttl'))).toBe(true);
  });
  it('healthy objects produce no error findings', () => {
    expect(f.filter((x) => x.resource.name.startsWith('web') && x.severity === 'err')).toEqual([]);
  });
});

describe('cluster analysis', () => {
  const a = analyzeCluster({ version: c.version, nodes: s.nodes, daemonsets: s.daemonsets, deployments: s.deployments, configmaps: s.configmaps, pods: s.pods, services: s.services, leases: s.leases, groups: [{ name: 'apps', versions: ['v1'] }], storageclasses: s.storageclasses, ingressclasses: s.ingressclasses, gatewayclasses: null, servicecidrs: s.servicecidrs, readyz: c.readyz });
  it('detects CNI, kube-proxy mode, cluster domain, control plane, missing metrics & gateway', () => {
    expect(a.cni.name).toBe('Calico'); expect(a.kubeProxy.mode).toBe('nftables'); expect(a.clusterDomain.domain).toBe('cluster.local');
    expect(a.controlPlane.every((x) => x.ready)).toBe(true);
    const st = Object.fromEntries(a.checks.map((x) => [x.id, x.status]));
    expect(st).toMatchObject({ api: 'ok', nodes: 'ok', cni: 'ok', dns: 'ok', metrics: 'warn', gateway: 'unknown', storage: 'ok', servicecidr: 'ok' });
    expect(a.nodes.filter((n) => n.controlPlane).length).toBe(1);
  });
  it('version skew policy', () => {
    expect(kubeletSkew('v1.37.0', 'v1.34.2')).toBe('ok'); expect(kubeletSkew('v1.37.0', 'v1.33.0')).toBe('too_old'); expect(kubeletSkew('v1.36.0', 'v1.37.0')).toBe('newer');
  });
  it('flannel alone → policy not enforced; managed cluster → control plane unobservable', () => {
    expect(detectCni([{ metadata: { name: 'kube-flannel-ds', namespace: 'kube-flannel' } }]).policy).toBe('no');
    const m = analyzeCluster({ nodes: s.nodes.slice(1), daemonsets: [], deployments: [], configmaps: [], pods: [], services: [], leases: [], groups: [], readyz: null });
    expect(m.checks.find((x) => x.id === 'cp')!.status).toBe('unknown');
    expect(m.checks.find((x) => x.id === 'kube-proxy')!.status).toBe('unknown');
  });
});

describe('network layers', () => {
  const n = buildNetwork(s, { clusterDomain: 'cluster.local' });
  it('node addresses + pod CIDR source; hostNetwork pods flagged', () => {
    const w1 = n.nodes.find((x) => x.name === 'worker-1')!;
    expect(w1.internalIP.value).toEqual(['192.168.56.11']); expect(w1.podCIDRs.source).toBe('observed');
    expect(w1.observedPodRanges.source).toBe('derived'); expect(w1.observedPodRanges.value).toContain('10.244.1.0/24');
    expect(n.pods.find((p) => p.name === 'calico-node-1')!.hostNetwork).toBe(true);
  });
  it('services: DNS, headless pod DNS, ready count, access path is conceptual', () => {
    const web = n.services.find((x) => x.name === 'web')!;
    expect(web.dns.value).toBe('web.kac-demo.svc.cluster.local'); expect(web.readyCount.value).toBe(3);
    expect(accessPath(web).map((x) => x.label)).toEqual(['NodeIP:NodePort', 'Service VIP (가상 IP)', 'EndpointSlice', 'Pod IP:targetPort']);
    const db = n.services.find((x) => x.name === 'db')!;
    expect(db.type).toBe('Headless'); expect(db.podDns!.value).toEqual(['db-0.db.kac-demo.svc.cluster.local']);
  });
  it('unknown cluster domain is not invented', () => {
    expect(buildNetwork(s).services[0].dns.value).toContain('미확인');
  });
});

describe('NetworkPolicy evaluation', () => {
  const nsl = Object.fromEntries(s.namespaces.map((x) => [x.metadata.name, x.metadata.labels]));
  it('deny-all blocks; allow rule with named port allows same-namespace', () => {
    expect(evaluateTraffic(s.networkpolicies, nsl, P('web-6d4cf56db6-k7x2p'), P('locked'), 80).allowed).toBe(false);
    const v = evaluateTraffic(s.networkpolicies, nsl, P('locked'), P('web-6d4cf56db6-k7x2p'), 80);
    expect(v.egress.isolated).toBe(true); expect(v.allowed).toBe(false);
    expect(evaluateTraffic(s.networkpolicies, nsl, P('mem-hog'), P('web-6d4cf56db6-k7x2p'), 80).allowed).toBe(true);
    expect(evaluateTraffic(s.networkpolicies, nsl, P('mem-hog'), P('web-6d4cf56db6-k7x2p'), 443).allowed).toBe(false);
    expect(evaluateTraffic(s.networkpolicies, nsl, P('coredns-7db6d8ff4d-x2k9p'), P('web-6d4cf56db6-k7x2p'), 80).allowed).toBe(false);
  });
  it('CIDR matching v4/v6', () => {
    expect(ipInCidr('10.244.1.5', '10.244.0.0/16')).toBe(true); expect(ipInCidr('10.245.1.5', '10.244.0.0/16')).toBe(false);
    expect(ipInCidr('fd00::1', 'fd00::/64')).toBe(true); expect(ipInCidr('fd01::1', 'fd00::/64')).toBe(false);
  });
});

describe('operations', () => {
  it('drain plan follows kubectl drain rules', () => {
    const plan = planDrain('worker-3', s.pods, s.poddisruptionbudgets, { ignoreDaemonSets: false, deleteEmptyDirData: false, force: false });
    const by = Object.fromEntries(plan.items.map((i) => [i.name, i.action]));
    expect(by['calico-node-3']).toBe('blocked'); expect(by['node-monitor-2']).toBe('blocked'); expect(by['mem-hog']).toBe('blocked');
    const ok = planDrain('worker-3', s.pods, s.poddisruptionbudgets, { ignoreDaemonSets: true, deleteEmptyDirData: true, force: true });
    expect(ok.blocked).toBe(0); expect(ok.items.find((i) => i.name === 'calico-node-3')!.action).toBe('skip');
    const cp = planDrain('cp-1', s.pods, [], { ignoreDaemonSets: true, deleteEmptyDirData: false, force: false });
    expect(cp.items.find((i) => i.name === 'etcd-cp-1')!.action).toBe('skip');
    const w1 = planDrain('worker-1', s.pods, s.poddisruptionbudgets, { ignoreDaemonSets: true, deleteEmptyDirData: true, force: false });
    expect(w1.items.find((i) => i.name === 'web-6d4cf56db6-k7x2p')!.pdbs[0]).toEqual({ name: 'web-pdb', disruptionsAllowed: 1 });
  });
  it('rollback picks previous revision and strips pod-template-hash', () => {
    const dep = s.deployments.find((d) => d.metadata.name === 'web');
    const r = rollbackPatch(dep, s.replicasets);
    expect(r.revision).toBe(1); expect(r.patch[0].value.spec.containers[0].image).toBe('nginx:1.26');
    expect(r.patch[0].value.metadata.labels['pod-template-hash']).toBeUndefined();
    expect(() => rollbackPatch(s.deployments.find((d) => d.metadata.name === 'api'), s.replicasets)).toThrow(/이전 리비전/);
  });
  it('DaemonSet placement explains the missing node', () => {
    const ds = s.daemonsets.find((d) => d.metadata.name === 'node-monitor');
    const pl = daemonSetPlacement(ds, s.nodes, s.pods);
    expect(pl.find((x) => x.node === 'cp-1')!.reasons[0]).toContain('control-plane');
    expect(pl.filter((x) => x.pod).length).toBe(3);
    expect(tolerates([{ operator: 'Exists' }], { key: 'x', effect: 'NoSchedule' })).toBe(true);
  });
});

describe('api server warnings', () => {
  it('parses Warning headers (PSA)', () => {
    expect(parseWarnings(['299 - "would violate PodSecurity \\"restricted:latest\\": allowPrivilegeEscalation != false"'])).toEqual(['would violate PodSecurity "restricted:latest": allowPrivilegeEscalation != false']);
  });
});
