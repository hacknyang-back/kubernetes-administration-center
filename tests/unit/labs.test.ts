import { describe, it, expect } from 'vitest';
import { authorize, saIdentity, createRbacLab, rbacAct, RBAC_LIBRARY, rbacGraph } from '../../packages/core/rbac.ts';
import { createNetpolLab, netpolAct, POLICY_LIBRARY, flowAllowed } from '../../packages/core/netpol-lab.ts';
import { createStorage, storageAct, runStorage, pvcOf, pvOf } from '../../packages/core/storage-sim.ts';

const lib = (id: string) => structuredClone(RBAC_LIBRARY.find((x) => x.id === id)!.obj);
describe('rbac', () => {
  it('RoleBinding to a ClusterRole never grants cluster-scoped resources; resourceNames never match list', () => {
    const o = { roles: [{ metadata: { name: 'one', namespace: 'a' }, rules: [{ apiGroups: [''], resources: ['configmaps'], resourceNames: ['cfg'], verbs: ['get', 'list'] }] }],
      clusterroles: [{ metadata: { name: 'nodes' }, rules: [{ apiGroups: [''], resources: ['nodes'], verbs: ['list'] }] }],
      rolebindings: [{ metadata: { name: 'rb', namespace: 'a' }, subjects: [{ kind: 'User', name: 'u' }], roleRef: { kind: 'ClusterRole', name: 'nodes' } }, { metadata: { name: 'rb2', namespace: 'a' }, subjects: [{ kind: 'User', name: 'u' }], roleRef: { kind: 'Role', name: 'one' } }],
      clusterrolebindings: [] };
    expect(authorize(o, { user: 'u', verb: 'list', group: '', resource: 'nodes' }).allowed).toBe(false);
    expect(authorize(o, { user: 'u', verb: 'get', group: '', resource: 'configmaps', namespace: 'a', name: 'cfg' }).allowed).toBe(true);
    expect(authorize(o, { user: 'u', verb: 'get', group: '', resource: 'configmaps', namespace: 'a', name: 'other' }).allowed).toBe(false);
    expect(authorize(o, { user: 'u', verb: 'list', group: '', resource: 'configmaps', namespace: 'a' }).allowed).toBe(false);
  });
  it('ServiceAccount groups match; roleRef is immutable; graph flags missing roles', () => {
    let st = rbacAct(createRbacLab(), { type: 'apply', obj: lib('rb-ci-pod-reader') });
    const g = rbacGraph(st, 'dev');
    expect(g.roles.find((r) => r.name === 'pod-reader')!.missing).toBe(true);
    const changed = lib('rb-ci-pod-reader'); changed.roleRef.name = 'deployer';
    st = rbacAct(st, { type: 'apply', obj: changed });
    expect(st.log.at(-1)!.text).toContain('immutable');
    st.clusterrolebindings.push({ metadata: { name: 'all-sa' }, subjects: [{ kind: 'Group', name: 'system:serviceaccounts:dev' }], roleRef: { kind: 'ClusterRole', name: 'view' } });
    expect(authorize(st, { ...saIdentity('dev', 'ci-bot'), verb: 'list', group: 'apps', resource: 'deployments', namespace: 'x' }).allowed).toBe(true);
  });
});

describe('netpol lab', () => {
  it('uses AND within one peer and OR across peers', () => {
    const p = (id: string) => structuredClone(POLICY_LIBRARY.find((x) => x.id === id)!.policy);
    let st = netpolAct(createNetpolLab(), { type: 'apply', policy: p('deny-ingress') });
    st = netpolAct(st, { type: 'apply', policy: p('be-to-db') });
    expect(flowAllowed(st, 'fe-db')).toBe(false);
    st = netpolAct(st, { type: 'apply', policy: p('or-trap') });
    expect(flowAllowed(st, 'fe-db')).toBe(true);
    expect(netpolAct(st, { type: 'apply', policy: { kind: 'Pod' } }).log.at(-1)!.text).toContain('거부');
  });
});

describe('storage sim', () => {
  it('Retain leaves a Released PV that does not rebind; missing class reports not found', () => {
    let st = storageAct(createStorage(), { type: 'createPVC', name: 'keep', request: 1, storageClassName: 'archive' });
    st = runStorage(st, 3);
    const pv = pvOf(st, 'keep')!; expect(pv.reclaimPolicy).toBe('Retain');
    st = runStorage(storageAct(st, { type: 'deletePVC', name: 'keep' }), 2);
    expect(st.pvs.find((v) => v.name === pv.name)!.phase).toBe('Released');
    st = runStorage(storageAct(st, { type: 'createPVC', name: 'keep2', request: 1, storageClassName: 'archive' }), 3);
    expect(pvOf(st, 'keep2')!.name).not.toBe(pv.name);
    st = runStorage(storageAct(st, { type: 'createPVC', name: 'bad', request: 1, storageClassName: 'nope' }), 2);
    expect(pvcOf(st, 'bad')!.phase).toBe('Pending');
    expect(st.log.some((e) => e.reason === 'ProvisioningFailed')).toBe(true);
  });
  it('RWO volume used from two nodes gives Multi-Attach error', () => {
    let st = runStorage(storageAct(createStorage(), { type: 'createPVC', name: 'd', request: 1 }), 3);
    st = runStorage(storageAct(st, { type: 'createPod', name: 'a', pvc: 'd', node: 'worker-1' }), 3);
    st = runStorage(storageAct(st, { type: 'createPod', name: 'b', pvc: 'd', node: 'worker-2' }), 3);
    expect(st.log.some((e) => e.reason === 'FailedAttachVolume' && e.message.includes('Multi-Attach'))).toBe(true);
  });
});

import { splitArgs } from '../../apps/web/src/components/PodTools.tsx';
describe('exec command line', () => {
  it('splits words and quotes without shell expansion', () => {
    expect(splitArgs('cat /etc/resolv.conf')).toEqual(['cat', '/etc/resolv.conf']);
    expect(splitArgs(`sh -c 'echo $HOME | wc -c'`)).toEqual(['sh', '-c', 'echo $HOME | wc -c']);
    expect(splitArgs(`echo "" x`)).toEqual(['echo', '', 'x']);
    expect(splitArgs('   ')).toEqual([]);
  });
});

describe('storage access modes', () => {
  it('RWO may be shared by pods on the same node; RWOP may not', () => {
    for (const [mode, expectErr] of [['ReadWriteOnce', false], ['ReadWriteOncePod', true]] as const) {
      let st = runStorage(storageAct(createStorage(), { type: 'createPVC', name: 'd', request: 1, accessModes: [mode] }), 3);
      st = runStorage(storageAct(st, { type: 'createPod', name: 'a', pvc: 'd', node: 'worker-1' }), 3);
      st = runStorage(storageAct(st, { type: 'createPod', name: 'b', pvc: 'd', node: 'worker-1' }), 3);
      expect(st.log.some((e) => e.reason === 'FailedAttachVolume' || (e.reason === 'FailedScheduling' && e.message.includes('ReadWriteOncePod'))), mode).toBe(expectErr);
      expect(pvOf(st, 'd')!.name).toMatch(/^pvc-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });
});
