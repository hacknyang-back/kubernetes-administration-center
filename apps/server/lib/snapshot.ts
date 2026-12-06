// Fetch many lists in parallel, resolved through discovery. Lists we cannot read (403, not installed)
// are omitted and reported, so the graph never claims an object is "missing" when it was just unreadable.
import { kget, KubeError } from './kube.ts';
import { discover, resourcePath } from './discovery.ts';
import { normalizeEvent, type KEvent } from '../../../packages/core/events.ts';

export type Snap = { s: Record<string, any[]>; unavailable: Record<string, string>; events: KEvent[] };

/** Find the served version of a resource (by group+plural) via discovery. */
export async function findResource(group: string, resource: string) {
  const d = await discover();
  return d.resources.find((r) => r.group === group && r.resource === resource) ?? null;
}

const GROUP: Record<string, string> = {
  nodes: '', namespaces: '', pods: '', services: '', configmaps: '', secrets: '', serviceaccounts: '', persistentvolumeclaims: '', persistentvolumes: '',
  deployments: 'apps', replicasets: 'apps', statefulsets: 'apps', daemonsets: 'apps', jobs: 'batch', cronjobs: 'batch',
  endpointslices: 'discovery.k8s.io', ingresses: 'networking.k8s.io', ingressclasses: 'networking.k8s.io', networkpolicies: 'networking.k8s.io', servicecidrs: 'networking.k8s.io',
  storageclasses: 'storage.k8s.io', roles: 'rbac.authorization.k8s.io', clusterroles: 'rbac.authorization.k8s.io', rolebindings: 'rbac.authorization.k8s.io', clusterrolebindings: 'rbac.authorization.k8s.io',
  horizontalpodautoscalers: 'autoscaling', poddisruptionbudgets: 'policy', gateways: 'gateway.networking.k8s.io', httproutes: 'gateway.networking.k8s.io', gatewayclasses: 'gateway.networking.k8s.io',
  leases: 'coordination.k8s.io',
};

export async function snapshot(keys: string[], ns?: string | null): Promise<Snap> {
  const s: Record<string, any[]> = {}; const unavailable: Record<string, string> = {};
  await Promise.all(keys.map(async (k) => {
    const r = await findResource(GROUP[k] ?? '', k);
    if (!r) { unavailable[k] = 'not_served'; return; }
    try {
      const list = await kget(resourcePath(r, r.namespaced ? ns : null));
      // Secrets: only metadata is needed for relations — drop values here, never forward them.
      s[k] = k === 'secrets' ? list.items.map((x: any) => ({ ...x, data: undefined, stringData: undefined })) : list.items;
    } catch (e: any) { unavailable[k] = e instanceof KubeError ? e.kind : 'error'; }
  }));
  const events = await listEvents(ns);
  return { s, unavailable, events };
}

// Events seen while KAC is connected are kept (memory) so diagnosis survives the 1h --event-ttl.
// shortcut: in-memory only, lost on restart; persist to DATA if operators need longer history.
const seen = new Map<string, KEvent & { retained?: boolean }>();
export async function listEvents(ns?: string | null): Promise<(KEvent & { retained?: boolean })[]> {
  let items: any[] = [];
  try { items = (await kget(ns ? `/apis/events.k8s.io/v1/namespaces/${ns}/events` : '/apis/events.k8s.io/v1/events')).items; }
  catch { try { items = (await kget(ns ? `/api/v1/namespaces/${ns}/events` : '/api/v1/events')).items; } catch { items = []; } }
  const live = new Set<string>();
  for (const e of items) { const n = normalizeEvent(e); live.add(n.uid); seen.set(n.uid, n); }
  if (seen.size > 5000) for (const k of [...seen.keys()].slice(0, seen.size - 5000)) seen.delete(k);
  return [...seen.values()].filter((e) => !ns || e.namespace === ns).map((e) => (live.has(e.uid) ? e : { ...e, retained: true }));
}

export function resetEventCache() { seen.clear(); }
