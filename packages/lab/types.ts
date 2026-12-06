// CKA Practice Lab extension point — INTERFACE ONLY (no scenarios implemented in this phase).
// Design: docs/EXTENSION_CKA_LAB.md. Verification reuses packages/core (graph, diagnose, selector, podstatus).
import type { Finding } from '../core/diagnose.ts';
import type { Graph } from '../core/graph.ts';

export type LabScenario = {
  id: string;                          // e.g. "cka-07-networkpolicy"
  title: { ko: string; en?: string };
  domain: 'cluster-architecture' | 'workloads' | 'services-networking' | 'storage' | 'troubleshooting';
  minVersion?: string;                 // e.g. "v1.35"
  prerequisites: Prereq[];             // evaluated against the readiness checks (packages/core/cluster.ts)
  clusterScoped: { kind: string; name: string }[]; // declared up front → conflict warning before setup
  setup: string;                       // multi-doc YAML; every object gets the ownership labels below
  task: string;                        // markdown shown to the learner
  checks: LabCheck[];
  reset: 'delete-owned';               // reset only deletes objects carrying this scenario's labels
};

export type Prereq = { check: string; status: 'ok' | 'warn' }; // check id from analyzeCluster().checks

/** Checks read the live cluster through the same snapshot the rest of KAC uses. */
export type LabCheck = {
  id: string; description: string;
  run: (ctx: { s: Record<string, any[]>; graph: Graph; findings: Finding[]; namespace: string }) => { pass: boolean; evidence: string };
};

export const LAB_LABELS = (scenario: string, attempt: string) => ({
  'app.kubernetes.io/managed-by': 'hacknyang-kac',
  'lab.hacknyang.io/scenario': scenario,
  'lab.hacknyang.io/attempt': attempt,
});
export const labNamespace = (scenario: string) => `kac-lab-${scenario}`.slice(0, 63);

export type LabState = 'idle' | 'preparing' | 'ready' | 'verifying' | 'passed' | 'failed' | 'resetting';
