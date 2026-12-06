import { describe, it, expect } from 'vitest';
import { sampleCluster } from '../fixtures/sample-cluster.ts';
import { tracePath, podRole, resolveTargetPort } from '../../packages/core/trace.ts';

const c = sampleCluster().objects as Record<string, any[]>;
const nsLabels = Object.fromEntries(c.namespaces.map((n: any) => [n.metadata.name, n.metadata.labels ?? { 'kubernetes.io/metadata.name': n.metadata.name }]));
const ctx = { domain: 'cluster.local', proxyMode: 'nftables', proxyPresent: true, cni: 'Calico', nsLabels };
const D = 'kac-demo';

describe('tracePath', () => {
  it('same-namespace Pod → web Service reaches a ready endpoint via DNS, DNAT, policy allow, named targetPort', () => {
    const t = tracePath(c, { namespace: D, name: 'db-0' }, { namespace: D, name: 'web' }, ctx);
    expect(t.result).toBe('ok');
    expect(t.hops.map((h) => h.id)).toEqual(['src', 'dns', 'answer', 'dnat', 'net', 'policy', 'arrive']);
    expect(t.hops.find((h) => h.id === 'dnat')!.detail).toContain('nftables');
    expect(t.endpoints.filter((e) => e.ready)).toHaveLength(3);
    expect(t.endpoints.every((e) => e.targetPort === 80)).toBe(true);
    expect(t.hops.find((h) => h.id === 'policy')!.detail).toContain('web-allow-ingress');
  });
  it('choosing a specific endpoint is honoured', () => {
    const t = tracePath(c, { namespace: D, name: 'db-0' }, { namespace: D, name: 'web' }, ctx, { endpoint: 'web-6d4cf56db6-z3t8w' });
    expect(t.chosen).toBe('web-6d4cf56db6-z3t8w');
  });
  it('egress deny-all also blocks DNS (UDP 53) — the classic NetworkPolicy gotcha', () => {
    const t = tracePath(c, { namespace: D, name: 'locked' }, { namespace: D, name: 'web' }, ctx);
    expect(t.result).toBe('dns-blocked');
    expect(t.hops.at(-1)!.ok).toBe(false);
  });
  it('Service without matching pods stops at DNAT with no endpoints', () => {
    const t = tracePath(c, { namespace: D, name: 'db-0' }, { namespace: D, name: 'backend' }, ctx);
    expect(t.result).toBe('no-endpoints');
    expect(t.hops.at(-1)!.id).toBe('dnat');
  });
  it('ingress policy that only allows kac-demo denies a kube-system client', () => {
    const t = tracePath(c, { namespace: 'kube-system', name: 'coredns-7db6d8ff4d-x2k9p' }, { namespace: D, name: 'web' }, ctx);
    expect(t.result).toBe('policy-denied');
  });
  it('unknown objects', () => {
    expect(tracePath(c, { namespace: D, name: 'nope' }, { namespace: D, name: 'web' }, ctx).result).toBe('not-found');
  });
});

describe('podRole / resolveTargetPort', () => {
  const byName = (n: string) => c.pods.find((p: any) => p.metadata.name.startsWith(n));
  it('classifies system pods', () => {
    expect(podRole(byName('kube-apiserver'))).toBe('control-plane');
    expect(podRole(byName('etcd'))).toBe('control-plane');
    expect(podRole(byName('kube-proxy'))).toBe('node-agent');
    expect(podRole(byName('calico-node'))).toBe('cni');
    expect(podRole(byName('coredns'))).toBe('dns');
    expect(podRole(byName('web-'))).toBe('workload');
  });
  it('named / numeric / missing targetPort', () => {
    const pod = { spec: { containers: [{ ports: [{ name: 'http', containerPort: 8080 }] }] } };
    expect(resolveTargetPort('http', pod, 80)).toBe(8080);
    expect(resolveTargetPort(9000, pod, 80)).toBe(9000);
    expect(resolveTargetPort(undefined, pod, 80)).toBe(80);
    expect(resolveTargetPort('grpc', pod, 80)).toBeNull();
  });
});
