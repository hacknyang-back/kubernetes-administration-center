import { describe, it, expect } from 'vitest';
import { createSim, run, act, tick, readyCount, depPods, TIMING, type SimState } from '../../packages/core/sim.ts';

const settle = (st: SimState, n = 12) => run(st, n);
const reasons = (st: SimState) => st.log.map((e) => e.reason);

describe('Cube Sandbox simulator', () => {
  it('apply → 3 ready pods spread over workers, none on the control plane, Service has 3 endpoints', () => {
    const st = settle(createSim());
    expect(readyCount(st)).toBe(3);
    const nodes = new Set(depPods(st).map((p) => p.node));
    expect(nodes.has('cp-1')).toBe(false); expect(nodes.size).toBe(3);
    expect(st.services[0].endpoints.filter((e) => e.ready)).toHaveLength(3);
    for (const r of ['SuccessfulCreate', 'Scheduled', 'Started', 'ScalingReplicaSet']) expect(reasons(st)).toContain(r);
  });

  it('self-healing: deleting a pod makes the ReplicaSet create a replacement', () => {
    let st = settle(createSim());
    const victim = depPods(st)[0].name;
    st = act(st, { type: 'deletePod', pod: victim });
    st = tick(st);
    expect(depPods(st).some((p) => p.name === victim)).toBe(false);
    expect(depPods(st)).toHaveLength(3);
    st = settle(st);
    expect(readyCount(st)).toBe(3);
  });

  it('scale beyond capacity → FailedScheduling with real message shape; adding a node schedules them', () => {
    let st = settle(createSim());
    st = settle(act(st, { type: 'scale', deployment: 'web', replicas: 15 }));
    const pending = depPods(st).filter((p) => !p.node);
    expect(pending).toHaveLength(3); // 3 workers × 1000m / 250m = 12
    const msg = st.log.filter((e) => e.reason === 'FailedScheduling').at(-1)!.message;
    expect(msg).toBe('0/4 nodes are available: 3 Insufficient cpu, 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }.');
    st = settle(act(st, { type: 'addNode' }));
    expect(readyCount(st)).toBe(15);
  });

  it('rolling update keeps ≥ replicas-maxUnavailable ready and ≤ replicas+maxSurge pods', () => {
    let st = settle(createSim({ replicas: 4 }));
    st = act(st, { type: 'setImage', deployment: 'web', image: 'nginx:1.28' });
    for (let i = 0; i < 30; i++) {
      st = tick(st);
      expect(readyCount(st)).toBeGreaterThanOrEqual(3); // 25% of 4
      expect(depPods(st).length).toBeLessThanOrEqual(5);
    }
    const [oldRs, newRs] = st.replicasets;
    expect(oldRs.replicas).toBe(0); expect(newRs.replicas).toBe(4); expect(newRs.revision).toBe(2);
    expect(depPods(st).every((p) => p.image === 'nginx:1.28' && p.ready)).toBe(true);
  });

  it('bad image stalls the rollout without losing service; rollback reuses the old ReplicaSet', () => {
    let st = settle(createSim());
    st = act(st, { type: 'setImage', deployment: 'web', image: 'nginx:1.28-typo' });
    st = run(st, TIMING.progressDeadline + 6);
    expect(readyCount(st)).toBe(3);
    expect(depPods(st).some((p) => p.status === 'ImagePullBackOff')).toBe(true);
    expect(reasons(st)).toContain('ProgressDeadlineExceeded');
    expect(st.services[0].endpoints.filter((e) => e.ready)).toHaveLength(3);
    st = settle(act(st, { type: 'rollback', deployment: 'web' }));
    expect(st.replicasets).toHaveLength(2);
    expect(st.replicasets[0].revision).toBe(3); expect(st.replicasets[0].replicas).toBe(3);
    expect(depPods(st).every((p) => p.image === 'nginx:1.27')).toBe(true);
  });

  it('node failure: NotReady + taint, endpoints drop, pods evicted after toleration and recreated elsewhere', () => {
    let st = settle(createSim());
    const node = depPods(st)[0].node!;
    st = tick(act(st, { type: 'nodeDown', node }));
    expect(st.nodes.find((n) => n.name === node)!.taints.map((t) => t.key)).toContain('node.kubernetes.io/unreachable');
    expect(st.services[0].endpoints.filter((e) => e.ready)).toHaveLength(2);
    st = settle(st, TIMING.evictAfter + 4);
    expect(reasons(st)).toContain('TaintManagerEviction');
    expect(readyCount(st)).toBe(3);
    expect(depPods(st).every((p) => p.node !== node)).toBe(true);
    expect(st.pods.some((p) => p.node === node && p.status === 'Terminating')).toBe(true); // stuck until kubelet returns
    st = settle(act(st, { type: 'nodeUp', node }));
    expect(st.pods.some((p) => p.node === node && p.status === 'Terminating')).toBe(false);
  });

  it('drain evicts pods and they land on other nodes; selector mismatch empties endpoints', () => {
    let st = settle(createSim());
    st = settle(act(st, { type: 'drain', node: 'worker-1' }));
    expect(readyCount(st)).toBe(3);
    expect(depPods(st).some((p) => p.node === 'worker-1')).toBe(false);
    st = settle(act(st, { type: 'setSelector', service: 'web', selector: { app: 'wbe' } }));
    expect(st.services[0].endpoints).toHaveLength(0);
  });

  it('crashing image ends up in CrashLoopBackOff with restarts', () => {
    const st = run(createSim({ image: 'busybox:crash' }), 20);
    expect(depPods(st).some((p) => p.status === 'CrashLoopBackOff' || p.restarts > 1)).toBe(true);
    expect(readyCount(st)).toBe(0);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(run(createSim(), 10))).toBe(JSON.stringify(run(createSim(), 10)));
  });
});

import { LESSONS } from '../../packages/core/lessons.ts';
import { REFS } from '../../packages/core/refs.ts';
import { ENGINES } from '../../packages/core/engines.ts';
describe('lessons', () => {
  for (const l of LESSONS) it(`"${l.id}" (${l.engine ?? 'cluster'}) is completable with its own solve() hints`, () => {
    const eng = ENGINES[l.engine ?? 'cluster'];
    let st = eng.init(l.preset); const ui = { selectedPod: null as string | null, selected: null as string | null };
    for (const [i, step] of l.steps.entries()) {
      for (let k = 0; k < 80 && !step.done(st, ui); k++) {
        const s = step.solve?.(st);
        if (s && 'select' in s) { ui.selectedPod = s.select; ui.selected = s.select; }
        else if (s) st = eng.act(st, s);
        if (eng.tick && (!s || k % 2)) st = eng.tick(st);
      }
      expect(step.done(st, ui), `${l.id} step ${i + 1} "${step.title}"`).toBe(true);
    }
    for (const r of l.refs) expect(REFS[r], r).toBeTruthy();
  });
});

import { pdbStatus, tolerates, SIMPLIFICATIONS } from '../../packages/core/sim.ts';
describe('scheduling constraints', () => {
  it('NoSchedule keeps existing pods, blocks new ones; toleration permits but does not attract', () => {
    let st = settle(createSim());
    const before = depPods(st).filter((p) => p.node === 'worker-3').length;
    st = act(st, { type: 'taint', node: 'worker-3', taint: { key: 'dedicated', value: 'gpu', effect: 'NoSchedule' }, on: true });
    st = settle(act(st, { type: 'scale', deployment: 'web', replicas: 6 }));
    expect(readyCount(st)).toBe(6);
    expect(depPods(st).filter((p) => p.node === 'worker-3').length).toBe(before);
    expect(tolerates([{ key: 'dedicated', operator: 'Equal', value: 'gpu', effect: 'NoSchedule' }], { key: 'dedicated', value: 'gpu', effect: 'NoSchedule' })).toBe(true);
    expect(tolerates([{ key: 'dedicated', operator: 'Exists' }], { key: 'dedicated', value: 'x', effect: 'NoExecute' })).toBe(true);
    expect(tolerates([{ key: 'dedicated', value: 'cpu', effect: 'NoSchedule' }], { key: 'dedicated', value: 'gpu', effect: 'NoSchedule' })).toBe(false);
  });
  it('nodeSelector is part of the template → new ReplicaSet; pods only on matching nodes; combined FailedScheduling reasons', () => {
    let st = settle(createSim({ replicas: 5 }));
    st = settle(act(st, { type: 'setTemplate', deployment: 'web', nodeSelector: { disktype: 'ssd' } }), 30);
    expect(st.replicasets).toHaveLength(2);
    const ssd = st.nodes.filter((n) => n.labels.disktype === 'ssd').map((n) => n.name);
    expect(depPods(st).every((p) => ssd.includes(p.node!))).toBe(true);
    expect(readyCount(st)).toBe(5);
    st = settle(act(st, { type: 'taint', node: ssd[0], taint: { key: 'maintenance', effect: 'NoExecute' }, on: true }), 8);
    expect(st.log.some((e) => e.reason === 'TaintManagerEviction')).toBe(true);
    const msg = st.log.filter((e) => e.reason === 'FailedScheduling').at(-1)!.message;
    expect(msg).toContain("didn't match Pod's node affinity/selector");
    expect(msg).toContain('untolerated taint {maintenance: }');
    expect(msg).toContain('Insufficient cpu');
  });
});

describe('PodDisruptionBudget + drain', () => {
  it('drain of two nodes is paced by the PDB (429 then retry); node failure is not', () => {
    let st = settle(createSim());
    st = act(st, { type: 'createPDB', minAvailable: 2 });
    expect(pdbStatus(st)!.disruptionsAllowed).toBe(1);
    st = act(act(st, { type: 'drain', node: 'worker-1' }), { type: 'drain', node: 'worker-2' });
    expect(st.log.some((e) => e.reason === 'EvictionBlocked')).toBe(true);
    for (let i = 0; i < 20; i++) { st = tick(st); expect(readyCount(st)).toBeGreaterThanOrEqual(2); }
    expect(st.draining).toHaveLength(0);
    expect(depPods(st).every((p) => p.node === 'worker-3')).toBe(true);
    st = act(st, { type: 'createPDB', minAvailable: 3 });
    st = run(act(st, { type: 'drain', node: 'worker-3' }), 6);
    expect(st.draining).toContain('worker-3'); expect(readyCount(st)).toBe(3); // blocked forever
    st = run(act(st, { type: 'nodeDown', node: 'worker-3' }), TIMING.evictAfter + 2);
    expect(st.log.some((e) => e.reason === 'TaintManagerEviction')).toBe(true); // involuntary: PDB does not apply
  });
});

describe('HorizontalPodAutoscaler', () => {
  it('scales up by the formula, caps at max, scales down only after the stabilization window', () => {
    let st = settle(createSim({ replicas: 2, load: 150 }));
    st = act(st, { type: 'createHPA', min: 2, max: 8, target: 50 });
    st = act(st, { type: 'setLoad', load: 1200 }); // 600m over 2 pods = 300m = 120% → ceil(2×2.4)=5
    st = tick(st);
    expect(st.deployments[0].replicas).toBe(5);
    expect(st.log.some((e) => e.reason === 'SuccessfulRescale' && e.message.startsWith('New size: 5;'))).toBe(true);
    st = settle(act(st, { type: 'setLoad', load: 4000 }), 20);
    expect(st.deployments[0].replicas).toBe(8); expect(st.hpa!.limited).toBe(true);
    st = act(st, { type: 'setLoad', load: 100 });
    st = run(st, TIMING.hpaWindow - 2);
    expect(st.deployments[0].replicas).toBe(8); // still inside the window
    st = run(st, 6);
    expect(st.deployments[0].replicas).toBe(2);
    expect(st.history.length).toBeGreaterThan(10);
  });
  it('documents every simplification', () => { expect(SIMPLIFICATIONS.length).toBeGreaterThan(6); });
});

import { lessonForRule, lessonsForKind } from '../../packages/core/lessons.ts';
describe('lesson links', () => {
  it('picks the taints lesson for taint/selector scheduling failures', () => {
    expect(lessonForRule('pod-unschedulable', '0/4 nodes are available: 1 Insufficient cpu')!.id).toBe('scheduling');
    expect(lessonForRule('pod-unschedulable', "3 node(s) didn't match Pod's node affinity/selector")!.id).toBe('taints-affinity');
    expect(lessonForRule('netpol-deny')!.id).toBe('netpol');
    expect(lessonsForKind('HorizontalPodAutoscaler')[0].id).toBe('hpa');
  });
});

import { QUIZ } from '../../packages/core/lessons.ts';
describe('quiz', () => {
  it('every lesson has valid understanding checks', () => {
    for (const l of LESSONS) {
      expect(QUIZ[l.id]?.length, l.id).toBeGreaterThan(0);
      for (const q of QUIZ[l.id]) { expect(q.answer).toBeLessThan(q.options.length); expect(q.why.length).toBeGreaterThan(10); }
    }
  });
});
