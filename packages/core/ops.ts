// Operation planning shared by server (execution) and UI (preview). Pure functions.
import { matchSelector } from './selector.ts';
import { isMirrorPod, ownerOf } from './podstatus.ts';

// ── Drain: same classification as `kubectl drain`.
// https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/
export type DrainOpts = { ignoreDaemonSets: boolean; deleteEmptyDirData: boolean; force: boolean };
export type DrainItem = { namespace: string; name: string; action: 'evict' | 'skip' | 'blocked'; reason: string; pdbs: { name: string; disruptionsAllowed: number }[] };

export function planDrain(node: string, pods: any[], pdbs: any[], o: DrainOpts) {
  const items: DrainItem[] = pods.filter((p) => p.spec?.nodeName === node).map((p) => {
    const base = { namespace: p.metadata.namespace, name: p.metadata.name };
    const pd = pdbs.filter((b) => b.metadata.namespace === p.metadata.namespace && matchSelector(b.spec?.selector, p.metadata.labels)).map((b) => ({ name: b.metadata.name, disruptionsAllowed: b.status?.disruptionsAllowed ?? 0 }));
    const done = p.status?.phase === 'Succeeded' || p.status?.phase === 'Failed';
    if (isMirrorPod(p)) return { ...base, action: 'skip', reason: 'mirror(static) Pod — API로 삭제할 수 없어 건너뜀', pdbs: pd };
    const owner = ownerOf(p);
    if (owner?.kind === 'DaemonSet') return o.ignoreDaemonSets ? { ...base, action: 'skip', reason: 'DaemonSet Pod — 무시(--ignore-daemonsets). DaemonSet 컨트롤러가 cordon된 노드에도 유지', pdbs: pd } : { ...base, action: 'blocked', reason: 'DaemonSet Pod — "DaemonSet Pod 무시"를 켜야 진행 가능', pdbs: pd };
    if (done) return { ...base, action: 'evict', reason: `완료된 Pod (${p.status.phase})`, pdbs: pd };
    if (!owner) { if (!o.force) return { ...base, action: 'blocked', reason: '컨트롤러 없는 Pod — 축출 시 다시 생성되지 않음. "강제(--force)"가 필요', pdbs: pd }; }
    const emptyDir = (p.spec?.volumes ?? []).some((v: any) => v.emptyDir);
    if (emptyDir && !o.deleteEmptyDirData) return { ...base, action: 'blocked', reason: 'emptyDir 사용 — 축출 시 데이터 삭제. "emptyDir 데이터 삭제 허용(--delete-emptydir-data)"이 필요', pdbs: pd };
    const pdbBlock = pd.find((b) => b.disruptionsAllowed < 1);
    return { ...base, action: 'evict', reason: [!owner && '컨트롤러 없음(강제)', emptyDir && 'emptyDir 데이터 삭제', pdbBlock && `PDB ${pdbBlock.name}: 현재 허용 중단 0 → 다른 Pod가 Ready가 될 때까지 축출 재시도(429)`].filter(Boolean).join(' · ') || `${owner?.kind ?? ''} ${owner?.name ?? ''}`.trim(), pdbs: pd };
  });
  return { items, blocked: items.filter((i) => i.action === 'blocked').length, evict: items.filter((i) => i.action === 'evict').length };
}

export const evictionBody = (ns: string, name: string) => ({ apiVersion: 'policy/v1', kind: 'Eviction', metadata: { name, namespace: ns } });

// ── Rollout. apps/v1 has no rollback subresource; `kubectl rollout undo` patches the Deployment's
// pod template with the previous ReplicaSet's template (minus pod-template-hash).
// https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#rolling-back-a-deployment
export const revisionOf = (rs: any) => +(rs.metadata?.annotations?.['deployment.kubernetes.io/revision'] ?? 0);

export function deploymentHistory(dep: any, replicasets: any[]) {
  return replicasets.filter((rs) => (rs.metadata.ownerReferences ?? []).some((o: any) => o.uid === dep.metadata.uid))
    .map((rs) => ({ name: rs.metadata.name, revision: revisionOf(rs), replicas: rs.status?.replicas ?? 0, ready: rs.status?.readyReplicas ?? 0, images: (rs.spec?.template?.spec?.containers ?? []).map((c: any) => c.image), changeCause: rs.metadata.annotations?.['kubernetes.io/change-cause'] ?? null, created: rs.metadata.creationTimestamp, rs }))
    .sort((a, b) => b.revision - a.revision);
}

export function rollbackPatch(dep: any, replicasets: any[], toRevision?: number) {
  const hist = deploymentHistory(dep, replicasets);
  if (hist.length < 2 && !toRevision) throw new Error(`되돌릴 이전 리비전이 없습니다 (보관된 ReplicaSet ${hist.length}개, revisionHistoryLimit=${dep.spec?.revisionHistoryLimit ?? 10}).`);
  const target = toRevision ? hist.find((h) => h.revision === toRevision) : hist[1];
  if (!target) throw new Error(`리비전 ${toRevision}을(를) 찾을 수 없습니다. revisionHistoryLimit(${dep.spec?.revisionHistoryLimit ?? 10})에 의해 정리되었을 수 있습니다.`);
  const tmpl = structuredClone(target.rs.spec.template);
  if (tmpl.metadata?.labels) delete tmpl.metadata.labels['pod-template-hash'];
  return { revision: target.revision, patch: [{ op: 'replace', path: '/spec/template', value: tmpl }] };
}

/** Same annotation kubectl rollout restart sets. */
export const restartPatch = (now = new Date()) => ({ spec: { template: { metadata: { annotations: { 'kubectl.kubernetes.io/restartedAt': now.toISOString() } } } } });

// ── DaemonSet placement: which nodes have no pod, and why (taints / nodeSelector / required affinity).
// https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/
export function tolerates(tolerations: any[] = [], taint: any): boolean {
  return tolerations.some((t) => {
    if (t.effect && t.effect !== taint.effect) return false;
    if (!t.key) return t.operator === 'Exists';
    if (t.key !== taint.key) return false;
    return t.operator === 'Exists' || (t.value ?? '') === (taint.value ?? '');
  });
}

function nodeTermMatches(term: any, n: any) {
  const labels = n.metadata.labels ?? {};
  const okExpr = (term.matchExpressions ?? []).every((e: any) => {
    const v = labels[e.key]; const has = v !== undefined;
    switch (e.operator) {
      case 'In': return has && e.values.includes(v); case 'NotIn': return !has || !e.values.includes(v);
      case 'Exists': return has; case 'DoesNotExist': return !has;
      case 'Gt': return has && +v > +e.values[0]; case 'Lt': return has && +v < +e.values[0];
      default: return false;
    }
  });
  const okFields = (term.matchFields ?? []).every((f: any) => f.key === 'metadata.name' && (f.operator === 'In' ? f.values.includes(n.metadata.name) : !f.values.includes(n.metadata.name)));
  return okExpr && okFields;
}

export function placementReasons(podSpec: any, n: any): string[] {
  const r: string[] = [];
  for (const [k, v] of Object.entries(podSpec?.nodeSelector ?? {})) if (n.metadata.labels?.[k] !== v) r.push(`nodeSelector ${k}=${v} 불일치`);
  const terms = podSpec?.affinity?.nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution?.nodeSelectorTerms;
  if (terms?.length && !terms.some((t: any) => nodeTermMatches(t, n))) r.push('required node affinity 불일치');
  for (const t of n.spec?.taints ?? []) if ((t.effect === 'NoSchedule' || t.effect === 'NoExecute') && !tolerates(podSpec?.tolerations, t)) r.push(`taint ${t.key}${t.value ? '=' + t.value : ''}:${t.effect} 미허용`);
  return r;
}

// Tolerations the DaemonSet controller adds to every DaemonSet pod.
// https://kubernetes.io/docs/concepts/workloads/controllers/daemonset/#taints-and-tolerations
const DS_AUTO = ['not-ready', 'unreachable', 'disk-pressure', 'memory-pressure', 'pid-pressure', 'unschedulable'].map((k) => ({ key: `node.kubernetes.io/${k}`, operator: 'Exists' }));

export function daemonSetPlacement(ds: any, nodes: any[], pods: any[]) {
  const spec = ds.spec?.template?.spec ?? {};
  const eff = { ...spec, tolerations: [...(spec.tolerations ?? []), ...DS_AUTO, ...(spec.hostNetwork ? [{ key: 'node.kubernetes.io/network-unavailable', operator: 'Exists' }] : [])] };
  return nodes.map((n) => {
    const pod = pods.find((p) => p.spec?.nodeName === n.metadata.name && (p.metadata.ownerReferences ?? []).some((o: any) => o.uid === ds.metadata.uid));
    return { node: n.metadata.name, pod: pod?.metadata.name ?? null, reasons: pod ? [] : placementReasons(eff, n) };
  });
}
