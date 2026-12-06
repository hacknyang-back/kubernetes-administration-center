// Resource relationship graph built only from real API fields
// (ownerReferences, selectors, volume refs, nodeName, EndpointSlice targetRef, backendRefs, RBAC subjects).
// Every edge says whether it was read directly ('observed') or computed by KAC ('derived').
import { matchSelector } from './selector.ts';
import { podView, type Health } from './podstatus.ts';

export type Source = 'observed' | 'derived' | 'concept';
export type GNode = { id: string; kind: string; name: string; namespace?: string; health?: Health; status?: string; missing?: boolean; info?: string };
export type GEdge = { from: string; to: string; rel: string; source: Source; note?: string; health?: Health };
export type Graph = { nodes: GNode[]; edges: GEdge[] };
export type Snapshot = Record<string, any[]>;

export const nid = (kind: string, ns: string | undefined | null, name: string) => `${kind}/${ns ?? ''}/${name}`;

export function buildGraph(s: Snapshot): Graph {
  const nodes = new Map<string, GNode>();
  const edges: GEdge[] = [];
  const byUid = new Map<string, string>();
  const add = (kind: string, o: any, extra: Partial<GNode> = {}) => {
    const id = nid(kind, o.metadata.namespace, o.metadata.name);
    nodes.set(id, { id, kind, name: o.metadata.name, namespace: o.metadata.namespace, ...extra });
    if (o.metadata.uid) byUid.set(o.metadata.uid, id);
    return id;
  };
  // Referenced-but-absent objects become 'missing' nodes so the UI can warn.
  const ref = (kind: string, ns: string | undefined, name: string) => {
    const id = nid(kind, ns, name);
    if (!nodes.has(id)) nodes.set(id, { id, kind, name, namespace: ns, missing: true, health: 'err', status: '없음(Missing)' });
    return id;
  };
  const edge = (from: string, to: string, rel: string, source: Source = 'observed', more: Partial<GEdge> = {}) => edges.push({ from, to, rel, source, ...more });
  const L = (k: string) => s[k] ?? [];

  const kinds: [string, string][] = [
    ['nodes', 'Node'], ['deployments', 'Deployment'], ['replicasets', 'ReplicaSet'], ['statefulsets', 'StatefulSet'], ['daemonsets', 'DaemonSet'],
    ['cronjobs', 'CronJob'], ['jobs', 'Job'], ['services', 'Service'], ['endpointslices', 'EndpointSlice'], ['ingresses', 'Ingress'],
    ['gateways', 'Gateway'], ['httproutes', 'HTTPRoute'], ['persistentvolumeclaims', 'PersistentVolumeClaim'], ['persistentvolumes', 'PersistentVolume'],
    ['storageclasses', 'StorageClass'], ['configmaps', 'ConfigMap'], ['secrets', 'Secret'], ['serviceaccounts', 'ServiceAccount'],
    ['roles', 'Role'], ['clusterroles', 'ClusterRole'], ['rolebindings', 'RoleBinding'], ['clusterrolebindings', 'ClusterRoleBinding'],
    ['horizontalpodautoscalers', 'HorizontalPodAutoscaler'], ['poddisruptionbudgets', 'PodDisruptionBudget'], ['networkpolicies', 'NetworkPolicy'],
  ];
  for (const [k, kind] of kinds) for (const o of L(k)) add(kind, o, extraFor(kind, o));
  for (const p of L('pods')) { const v = podView(p); add('Pod', p, { health: v.health, status: v.status, info: p.status?.podIP }); }

  // ownerReferences (Deployment→ReplicaSet→Pod, CronJob→Job→Pod, StatefulSet/DaemonSet→Pod, ...)
  for (const list of Object.values(s)) for (const o of list ?? []) {
    const me = byUid.get(o.metadata?.uid);
    if (!me) continue;
    for (const r of o.metadata.ownerReferences ?? []) {
      const owner = byUid.get(r.uid);
      if (owner) edge(owner, me, r.controller ? 'controls' : 'owns');
    }
  }

  for (const p of L('pods')) {
    const ns = p.metadata.namespace; const me = nid('Pod', ns, p.metadata.name);
    if (p.spec?.nodeName) edge(me, nodes.has(nid('Node', undefined, p.spec.nodeName)) ? nid('Node', undefined, p.spec.nodeName) : ref('Node', undefined, p.spec.nodeName), 'scheduled on');
    const sa = p.spec?.serviceAccountName ?? 'default';
    if (s.serviceaccounts) { const id = nid('ServiceAccount', ns, sa); edge(me, nodes.has(id) ? id : ref('ServiceAccount', ns, sa), 'runs as'); }
    for (const r of podRefs(p)) {
      if (!s[r.list]) continue; // not fetched (e.g. no permission) → don't claim missing
      const id = nid(r.kind, ns, r.name);
      if (!nodes.has(id) && r.optional) continue;
      edge(me, nodes.has(id) ? id : ref(r.kind, ns, r.name), r.rel, 'observed', r.optional ? { note: 'optional' } : {});
    }
  }

  // Service → EndpointSlice (label kubernetes.io/service-name) → Pod (targetRef)
  for (const es of L('endpointslices')) {
    const ns = es.metadata.namespace; const me = nid('EndpointSlice', ns, es.metadata.name);
    const svc = es.metadata.labels?.['kubernetes.io/service-name'];
    if (svc) edge(nodes.has(nid('Service', ns, svc)) ? nid('Service', ns, svc) : ref('Service', ns, svc), me, 'endpoints');
    for (const ep of es.endpoints ?? []) {
      if (ep.targetRef?.kind !== 'Pod') continue;
      const pid = nid('Pod', ep.targetRef.namespace ?? ns, ep.targetRef.name);
      const c = ep.conditions ?? {};
      const ready = c.ready !== false; // nil ready = unknown, treated as ready by consumers
      edge(me, nodes.has(pid) ? pid : ref('Pod', ns, ep.targetRef.name), 'targets', 'observed', {
        health: ready ? 'ok' : c.terminating ? 'info' : 'warn',
        note: [ready ? 'ready' : 'not ready', c.serving === false ? 'not serving' : c.serving ? 'serving' : '', c.terminating ? 'terminating' : ''].filter(Boolean).join(', '),
      });
    }
  }
  // Services with a selector but no EndpointSlice fetched: derive selector matches.
  for (const svc of L('services')) {
    const ns = svc.metadata.namespace;
    if (!svc.spec?.selector || L('endpointslices').some((e) => e.metadata.namespace === ns && e.metadata.labels?.['kubernetes.io/service-name'] === svc.metadata.name)) continue;
    for (const p of L('pods')) if (p.metadata.namespace === ns && matchSelector({ matchLabels: svc.spec.selector }, p.metadata.labels)) edge(nid('Service', ns, svc.metadata.name), nid('Pod', ns, p.metadata.name), 'selects', 'derived');
  }

  for (const st of L('statefulsets')) if (st.spec?.serviceName) {
    const ns = st.metadata.namespace; const id = nid('Service', ns, st.spec.serviceName);
    edge(nodes.has(id) ? id : ref('Service', ns, st.spec.serviceName), nid('StatefulSet', ns, st.metadata.name), 'governs');
  }

  for (const ing of L('ingresses')) {
    const ns = ing.metadata.namespace; const me = nid('Ingress', ns, ing.metadata.name);
    const backends = [ing.spec?.defaultBackend, ...(ing.spec?.rules ?? []).flatMap((r: any) => (r.http?.paths ?? []).map((p: any) => p.backend))].filter(Boolean);
    for (const b of backends) if (b.service?.name) { const id = nid('Service', ns, b.service.name); edge(me, nodes.has(id) ? id : ref('Service', ns, b.service.name), 'routes to'); }
  }
  for (const r of L('httproutes')) {
    const ns = r.metadata.namespace; const me = nid('HTTPRoute', ns, r.metadata.name);
    for (const p of r.spec?.parentRefs ?? []) if (!p.kind || p.kind === 'Gateway') { const id = nid('Gateway', p.namespace ?? ns, p.name); edge(nodes.has(id) ? id : ref('Gateway', p.namespace ?? ns, p.name), me, 'attaches'); }
    for (const rule of r.spec?.rules ?? []) for (const b of rule.backendRefs ?? []) if (!b.kind || b.kind === 'Service') {
      const id = nid('Service', b.namespace ?? ns, b.name); edge(me, nodes.has(id) ? id : ref('Service', b.namespace ?? ns, b.name), 'routes to');
    }
  }

  for (const pvc of L('persistentvolumeclaims')) {
    const ns = pvc.metadata.namespace; const me = nid('PersistentVolumeClaim', ns, pvc.metadata.name);
    if (pvc.spec?.volumeName && s.persistentvolumes) { const id = nid('PersistentVolume', undefined, pvc.spec.volumeName); edge(me, nodes.has(id) ? id : ref('PersistentVolume', undefined, pvc.spec.volumeName), 'bound to'); }
    if (pvc.spec?.storageClassName && s.storageclasses) { const id = nid('StorageClass', undefined, pvc.spec.storageClassName); edge(me, nodes.has(id) ? id : ref('StorageClass', undefined, pvc.spec.storageClassName), 'class'); }
  }
  for (const pv of L('persistentvolumes')) if (pv.spec?.storageClassName && nodes.has(nid('StorageClass', undefined, pv.spec.storageClassName))) edge(nid('PersistentVolume', undefined, pv.metadata.name), nid('StorageClass', undefined, pv.spec.storageClassName), 'class');

  for (const b of [...L('rolebindings'), ...L('clusterrolebindings')]) {
    const bk = b.metadata.namespace ? 'RoleBinding' : 'ClusterRoleBinding'; const me = nid(bk, b.metadata.namespace, b.metadata.name);
    for (const sub of b.subjects ?? []) if (sub.kind === 'ServiceAccount') { const id = nid('ServiceAccount', sub.namespace, sub.name); if (nodes.has(id)) edge(id, me, 'bound by'); }
    const rr = b.roleRef; if (!rr) continue;
    const rns = rr.kind === 'Role' ? b.metadata.namespace : undefined; const id = nid(rr.kind, rns, rr.name);
    if ((rr.kind === 'Role' && s.roles) || (rr.kind === 'ClusterRole' && s.clusterroles)) edge(me, nodes.has(id) ? id : ref(rr.kind, rns, rr.name), 'grants');
  }

  for (const h of L('horizontalpodautoscalers')) {
    const ns = h.metadata.namespace; const t = h.spec?.scaleTargetRef; if (!t) continue;
    const id = nid(t.kind, ns, t.name); edge(nid('HorizontalPodAutoscaler', ns, h.metadata.name), nodes.has(id) ? id : ref(t.kind, ns, t.name), 'scales');
  }
  for (const pdb of L('poddisruptionbudgets')) for (const p of L('pods')) if (p.metadata.namespace === pdb.metadata.namespace && matchSelector(pdb.spec?.selector, p.metadata.labels))
    edge(nid('PodDisruptionBudget', pdb.metadata.namespace, pdb.metadata.name), nid('Pod', p.metadata.namespace, p.metadata.name), 'protects', 'derived');
  for (const np of L('networkpolicies')) for (const p of L('pods')) if (p.metadata.namespace === np.metadata.namespace && matchSelector(np.spec?.podSelector, p.metadata.labels))
    edge(nid('NetworkPolicy', np.metadata.namespace, np.metadata.name), nid('Pod', p.metadata.namespace, p.metadata.name), 'applies to', 'derived');

  return { nodes: [...nodes.values()], edges };
}

function extraFor(kind: string, o: any): Partial<GNode> {
  const st = o.status ?? {}; const sp = o.spec ?? {};
  switch (kind) {
    case 'Node': {
      const ready = (st.conditions ?? []).find((c: any) => c.type === 'Ready');
      return { health: ready?.status === 'True' ? (sp.unschedulable ? 'warn' : 'ok') : 'err', status: ready?.status === 'True' ? (sp.unschedulable ? 'Ready,SchedulingDisabled' : 'Ready') : 'NotReady' };
    }
    case 'Deployment': case 'StatefulSet': case 'ReplicaSet': {
      const want = sp.replicas ?? 1, ready = st.readyReplicas ?? 0;
      const rev = o.metadata.annotations?.['deployment.kubernetes.io/revision'];
      return { health: ready >= want ? (want === 0 ? 'idle' : 'ok') : 'warn', status: `${ready}/${want}${rev ? ` · rev ${rev}` : ''}` };
    }
    case 'DaemonSet': return { health: (st.numberReady ?? 0) >= (st.desiredNumberScheduled ?? 0) ? 'ok' : 'warn', status: `${st.numberReady ?? 0}/${st.desiredNumberScheduled ?? 0}` };
    case 'PersistentVolumeClaim': case 'PersistentVolume': return { health: st.phase === 'Bound' ? 'ok' : st.phase === 'Pending' || st.phase === 'Available' ? 'warn' : st.phase === 'Released' ? 'idle' : 'err', status: st.phase };
    case 'Service': return { status: sp.type === 'ClusterIP' && sp.clusterIP === 'None' ? 'Headless' : sp.type, info: sp.clusterIP };
    case 'Job': return { health: st.failed && !st.succeeded ? 'err' : st.succeeded ? 'idle' : 'info', status: st.succeeded ? 'Complete' : st.failed ? `Failed ${st.failed}` : 'Running' };
    default: return {};
  }
}

type PodRef = { kind: string; list: string; name: string; rel: string; optional?: boolean };
/** Every ConfigMap/Secret/PVC a Pod spec references, with where it came from. */
export function podRefs(p: any): PodRef[] {
  const out: PodRef[] = [];
  const sp = p.spec ?? {};
  for (const v of sp.volumes ?? []) {
    if (v.configMap) out.push({ kind: 'ConfigMap', list: 'configmaps', name: v.configMap.name, rel: `mounts (${v.name})`, optional: v.configMap.optional });
    if (v.secret) out.push({ kind: 'Secret', list: 'secrets', name: v.secret.secretName, rel: `mounts (${v.name})`, optional: v.secret.optional });
    if (v.persistentVolumeClaim) out.push({ kind: 'PersistentVolumeClaim', list: 'persistentvolumeclaims', name: v.persistentVolumeClaim.claimName, rel: `mounts (${v.name})` });
    for (const src of v.projected?.sources ?? []) {
      if (src.configMap) out.push({ kind: 'ConfigMap', list: 'configmaps', name: src.configMap.name, rel: `projects (${v.name})`, optional: src.configMap.optional });
      if (src.secret) out.push({ kind: 'Secret', list: 'secrets', name: src.secret.name, rel: `projects (${v.name})`, optional: src.secret.optional });
    }
  }
  for (const c of [...(sp.initContainers ?? []), ...(sp.containers ?? [])]) {
    for (const e of c.envFrom ?? []) {
      if (e.configMapRef) out.push({ kind: 'ConfigMap', list: 'configmaps', name: e.configMapRef.name, rel: `envFrom (${c.name})`, optional: e.configMapRef.optional });
      if (e.secretRef) out.push({ kind: 'Secret', list: 'secrets', name: e.secretRef.name, rel: `envFrom (${c.name})`, optional: e.secretRef.optional });
    }
    for (const e of c.env ?? []) {
      const cm = e.valueFrom?.configMapKeyRef, sk = e.valueFrom?.secretKeyRef;
      if (cm) out.push({ kind: 'ConfigMap', list: 'configmaps', name: cm.name, rel: `env ${e.name} (${c.name})`, optional: cm.optional });
      if (sk) out.push({ kind: 'Secret', list: 'secrets', name: sk.name, rel: `env ${e.name} (${c.name})`, optional: sk.optional });
    }
  }
  for (const s of sp.imagePullSecrets ?? []) out.push({ kind: 'Secret', list: 'secrets', name: s.name, rel: 'imagePullSecret', optional: true });
  const seen = new Set<string>();
  return out.filter((r) => { const k = `${r.kind}/${r.name}/${r.rel}`; return seen.has(k) ? false : (seen.add(k), true); });
}

/** Sub-graph reachable from `id` within `depth` hops, following edges both up and down. */
export function neighborhood(g: Graph, id: string, depth = 2): Graph {
  const keep = new Set([id]);
  let frontier = [id];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const e of g.edges) {
      if (frontier.includes(e.from) && !keep.has(e.to)) { keep.add(e.to); next.push(e.to); }
      if (frontier.includes(e.to) && !keep.has(e.from)) { keep.add(e.from); next.push(e.from); }
    }
    frontier = next;
  }
  return { nodes: g.nodes.filter((n) => keep.has(n.id)), edges: g.edges.filter((e) => keep.has(e.from) && keep.has(e.to)) };
}
