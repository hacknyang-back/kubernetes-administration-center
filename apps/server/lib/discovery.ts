// API discovery: what groups/versions/resources this cluster actually serves (incl. CRDs).
// https://kubernetes.io/docs/concepts/overview/kubernetes-api/#discovery-api
import { kget } from './kube.ts';

export type ApiResource = {
  group: string; version: string; resource: string; kind: string;
  namespaced: boolean; verbs: string[]; shortNames: string[];
};

let cache: { at: number; resources: ApiResource[]; groups: { name: string; preferred: string; versions: string[] }[] } | null = null;

export function clearDiscovery() { cache = null; }

export async function discover(force = false) {
  if (cache && !force && Date.now() - cache.at < 5 * 60_000) return cache;
  const core = await kget('/api/v1');
  const apis = await kget('/apis');
  const groups = (apis.groups ?? []).map((g: any) => ({ name: g.name, preferred: g.preferredVersion?.version ?? g.versions[0]?.version, versions: g.versions.map((v: any) => v.version) }));
  const lists = await Promise.allSettled(groups.map((g: any) => kget(`/apis/${g.name}/${g.preferred}`).then((l) => ({ g, l }))));
  const resources: ApiResource[] = [];
  const push = (group: string, version: string, list: any) => {
    for (const r of list.resources ?? []) {
      if (r.name.includes('/')) continue; // subresources
      resources.push({ group, version, resource: r.name, kind: r.kind, namespaced: !!r.namespaced, verbs: r.verbs ?? [], shortNames: r.shortNames ?? [] });
    }
  };
  push('', 'v1', core);
  for (const x of lists) if (x.status === 'fulfilled') push(x.value.g.name, x.value.g.preferred, x.value.l);
  cache = { at: Date.now(), resources, groups: [{ name: '', preferred: 'v1', versions: ['v1'] }, ...groups] };
  return cache;
}

export function hasGroupVersion(groups: { name: string; versions: string[] }[], group: string, version?: string) {
  const g = groups.find((x) => x.name === group);
  return !!g && (!version || g.versions.includes(version));
}

export function resourcePath(r: { group: string; version: string; resource: string; namespaced?: boolean }, ns?: string | null, name?: string) {
  const base = r.group ? `/apis/${r.group}/${r.version}` : `/api/${r.version}`;
  return `${base}${r.namespaced && ns ? `/namespaces/${encodeURIComponent(ns)}` : ''}/${r.resource}${name ? `/${encodeURIComponent(name)}` : ''}`;
}
