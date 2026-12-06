// KAC HTTP API. Reads are open in read-only mode; every write requires admin mode, is audited,
// and high-impact writes require typing the resource name (confirm).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import YAML from 'yaml';
import { kreq, kget, kstream, KubeError, loadConfig, configInfo, connected, FIELD_MANAGER } from '../lib/kube.ts';
import { discover, clearDiscovery, resourcePath, type ApiResource } from '../lib/discovery.ts';
import { snapshot, listEvents, resetEventCache, findResource } from '../lib/snapshot.ts';
import { audit, readAudit, getMode, setMode } from '../lib/store.ts';
import { execOnce, probeScript, parseProbe, startForward, stopForward, stopAllForwards, listForwards } from '../lib/stream.ts';
import { analyzeCluster, detectClusterDomain, detectKubeProxy } from '../../../packages/core/cluster.ts';
import { tracePath } from '../../../packages/core/trace.ts';
import { buildGraph, neighborhood, nid } from '../../../packages/core/graph.ts';
import { buildNetwork, accessPath } from '../../../packages/core/network.ts';
import { evaluateTraffic } from '../../../packages/core/netpol.ts';
import { diagnose } from '../../../packages/core/diagnose.ts';
import { eventsFor } from '../../../packages/core/events.ts';
import { planDrain, evictionBody, rollbackPatch, restartPatch, deploymentHistory, daemonSetPlacement, type DrainOpts } from '../../../packages/core/ops.ts';
import { kubectlFor } from '../../../packages/core/kubectl.ts';
import { lineDiff, stripForDiff } from '../../../packages/core/diff.ts';
import { REFS } from '../../../packages/core/refs.ts';
import { rbacGraph } from '../../../packages/core/rbac.ts';

const SYSTEM_NS = new Set(['kube-system', 'kube-public', 'kube-node-lease']);
const RBAC_KINDS = new Set(['Role', 'ClusterRole', 'RoleBinding', 'ClusterRoleBinding']);
const MASK = (n: number) => `<masked: ${n} bytes>`;

// ── helpers
class HttpError extends Error { statusCode: number; code: string; constructor(s: number, code: string, msg: string) { super(msg); this.statusCode = s; this.code = code; } }

async function gvr(q: any): Promise<ApiResource> {
  const [g, version, resource] = String(q.gvr ?? '').split('/');
  const group = g === 'core' ? '' : g;
  const d = await discover();
  const r = d.resources.find((x) => x.group === group && x.resource === resource && (!version || x.version === version)) ?? d.resources.find((x) => x.group === group && x.resource === resource);
  if (!r) throw new HttpError(404, 'not_served', `이 클러스터는 ${q.gvr}를 제공하지 않습니다 (API Discovery 결과에 없음).`);
  return r;
}

export function maskSecret(o: any) {
  if (o?.kind !== 'Secret') return o;
  const c = { ...o, data: Object.fromEntries(Object.entries(o.data ?? {}).map(([k, v]) => [k, MASK(Buffer.from(String(v), 'base64').length)])) };
  if (o.stringData) c.stringData = Object.fromEntries(Object.keys(o.stringData).map((k) => [k, MASK(0)]));
  if (c.metadata?.annotations?.['kubectl.kubernetes.io/last-applied-configuration']) c.metadata = { ...c.metadata, annotations: { ...c.metadata.annotations, 'kubectl.kubernetes.io/last-applied-configuration': '<masked>' } };
  return c;
}
const maskList = (r: ApiResource, items: any[]) => (r.kind === 'Secret' ? items.map((i) => maskSecret({ ...i, kind: 'Secret' })) : items);

let identity: string | null = null;
async function whoami() {
  try {
    const r = await kreq({ method: 'POST', path: '/apis/authentication.k8s.io/v1/selfsubjectreviews', body: { apiVersion: 'authentication.k8s.io/v1', kind: 'SelfSubjectReview' } });
    identity = r.data.status?.userInfo?.username ?? null;
    return r.data.status?.userInfo ?? null;
  } catch { return null; }
}

type MutateOpts = { action: string; target: string; dryRun?: boolean; confirmNeeded?: string | null; confirm?: string; fn: () => Promise<any> };
async function mutate(o: MutateOpts) {
  if (!o.dryRun && getMode() !== 'admin') throw new HttpError(403, 'read_only', '읽기 전용 모드입니다. 상단에서 관리 모드로 전환한 뒤 다시 시도하세요.');
  if (!o.dryRun && o.confirmNeeded && o.confirm !== o.confirmNeeded) throw new HttpError(428, 'confirm_required', `영향이 큰 작업입니다. 확인을 위해 "${o.confirmNeeded}"를 정확히 입력하세요.`);
  try {
    const r = await o.fn();
    audit({ action: o.action, target: o.target, dryRun: !!o.dryRun, result: 'ok', identity, context: configInfo().current, warnings: r?.warnings });
    return r;
  } catch (e: any) {
    audit({ action: o.action, target: o.target, dryRun: !!o.dryRun, result: 'error', status: e.status ?? e.statusCode, message: String(e.message).slice(0, 300), identity, context: configInfo().current });
    throw e;
  }
}

const impactConfirm = (r: ApiResource, ns: string | null | undefined, name: string, always = false) =>
  always || !r.namespaced || SYSTEM_NS.has(ns ?? '') || RBAC_KINDS.has(r.kind) ? name : null;

const SNAP_ALL = ['nodes', 'namespaces', 'pods', 'deployments', 'replicasets', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs', 'services', 'endpointslices', 'ingresses', 'gateways', 'httproutes',
  'persistentvolumeclaims', 'persistentvolumes', 'storageclasses', 'configmaps', 'secrets', 'serviceaccounts', 'roles', 'clusterroles', 'rolebindings', 'clusterrolebindings', 'horizontalpodautoscalers', 'poddisruptionbudgets', 'networkpolicies'];

let cniCache: { name: string | null; policy: string } | undefined;

export async function apiRoutes(app: FastifyInstance) {
  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof KubeError) return reply.code(err.status >= 400 ? err.status : 502).send({ error: err.kind, k8sStatus: err.status, reason: err.reason, message: err.message, details: err.details });
    const status = err.statusCode ?? 500;
    reply.code(status).send({ error: err.code ?? 'error', message: err.message });
  });

  // ── session / connection
  app.get('/session', async () => {
    const info = configInfo();
    let version = null, user = null, error = info.error;
    if (connected()) {
      try { version = await kget('/version'); user = await whoami(); } catch (e: any) { error = `${e.kind ?? 'error'}: ${e.message}`; }
    }
    return { connected: connected() && !!version, sample: process.env.KAC_SAMPLE === '1', mode: getMode(), config: info, version, user, error };
  });
  app.post('/context', async (req: any) => {
    const r = loadConfig(req.body?.context); clearDiscovery(); resetEventCache(); cniCache = undefined; setMode('read'); stopAllForwards();
    audit({ action: 'context.switch', target: req.body?.context ?? '(default)', result: r.ok ? 'ok' : 'error', message: r.error ?? undefined });
    return r;
  });
  app.post('/mode', async (req: any) => {
    const m = req.body?.mode === 'admin' ? 'admin' : 'read';
    setMode(m); audit({ action: 'mode.' + m, target: 'kac', result: 'ok', identity, context: configInfo().current });
    return { mode: m };
  });

  app.get('/refs', async () => REFS);
  app.get('/audit', async () => readAudit());
  app.get('/discovery', async (req: any) => discover(req.query.force === '1'));

  // ── cluster overview & readiness checks (read-only)
  app.get('/overview', async () => {
    const d = await discover();
    const has = (g: string, res: string) => d.resources.some((r) => r.group === g && r.resource === res);
    const opt = async (p: string) => { try { return (await kget(p)).items; } catch { return null; } };
    const [version, readyz, nodes, daemonsets, deployments, configmaps, pods, services, leases, storageclasses, ingressclasses, gatewayclasses, servicecidrs, namespaces] = await Promise.all([
      kget('/version'), kreq({ path: '/readyz', query: { verbose: 1 }, accept: 'text/plain' }).then((r) => String(r.data)).catch((e) => e.status === 500 ? String(e.message) : null),
      opt('/api/v1/nodes'), opt('/apis/apps/v1/daemonsets'), opt('/apis/apps/v1/namespaces/kube-system/deployments'), opt('/api/v1/namespaces/kube-system/configmaps'),
      opt('/api/v1/namespaces/kube-system/pods'), opt('/api/v1/namespaces/kube-system/services'), opt('/apis/coordination.k8s.io/v1/namespaces/kube-system/leases'),
      opt('/apis/storage.k8s.io/v1/storageclasses'), opt('/apis/networking.k8s.io/v1/ingressclasses'),
      has('gateway.networking.k8s.io', 'gatewayclasses') ? opt(resourcePath((await findResource('gateway.networking.k8s.io', 'gatewayclasses'))!)) : Promise.resolve(null),
      has('networking.k8s.io', 'servicecidrs') ? opt('/apis/networking.k8s.io/v1/servicecidrs') : Promise.resolve(null), opt('/api/v1/namespaces'),
    ]);
    const mg = d.groups.find((g) => g.name === 'metrics.k8s.io');
    let metricsOk: boolean | null = null;
    if (mg) { try { await kget(`/apis/metrics.k8s.io/${mg.versions.includes('v1') ? 'v1' : mg.preferred}/nodes`); metricsOk = true; } catch { metricsOk = false; } }
    const a = analyzeCluster({ version, nodes: nodes ?? [], daemonsets: daemonsets ?? [], deployments: deployments ?? [], configmaps: configmaps ?? [], pods: pods ?? [], services: services ?? [], leases: leases ?? [], groups: d.groups, storageclasses, ingressclasses, gatewayclasses, servicecidrs, readyz, metricsOk });
    cniCache = { name: a.cni.name, policy: a.cni.policy };
    return { ...a, counts: { nodes: nodes?.length ?? null, namespaces: namespaces?.length ?? null, apiGroups: d.groups.length, resources: d.resources.length }, namespaces: (namespaces ?? []).map((n: any) => ({ name: n.metadata.name, labels: n.metadata.labels ?? {} })), unreadable: { nodes: nodes === null, daemonsets: daemonsets === null } };
  });

  // ── generic read
  app.get('/list', async (req: any) => {
    const r = await gvr(req.query);
    const list = await kget(resourcePath(r, r.namespaced ? req.query.namespace : null), { labelSelector: req.query.labelSelector, fieldSelector: req.query.fieldSelector, limit: req.query.limit });
    return { resource: r, resourceVersion: list.metadata?.resourceVersion, items: maskList(r, list.items ?? []), continue: list.metadata?.continue ?? null };
  });
  app.get('/object', async (req: any) => {
    const r = await gvr(req.query);
    const obj = maskSecret({ ...(await kget(resourcePath(r, req.query.namespace, req.query.name))), kind: r.kind });
    const events = eventsFor(await listEvents(r.namespaced ? req.query.namespace : null), r.kind, r.namespaced ? req.query.namespace : undefined, req.query.name);
    return { resource: r, object: obj, events, kubectl: kubectlFor('get', { kind: r.kind, name: req.query.name, namespace: req.query.namespace }) };
  });
  // Revealing a Secret value is an explicit, audited action; the value itself is never logged.
  app.post('/secret/reveal', async (req: any) => {
    const { namespace, name, key } = req.body ?? {};
    const s = await kget(`/api/v1/namespaces/${encodeURIComponent(namespace)}/secrets/${encodeURIComponent(name)}`);
    if (!(key in (s.data ?? {}))) throw new HttpError(404, 'not_found', `키 ${key}가 없습니다.`);
    audit({ action: 'secret.reveal', target: `Secret ${namespace}/${name} key=${key}`, result: 'ok', identity, context: configInfo().current });
    return { value: Buffer.from(s.data[key], 'base64').toString('utf8') };
  });

  app.get('/events', async (req: any) => {
    const ev = await listEvents(req.query.namespace || null);
    return ev.sort((a, b) => String(b.last).localeCompare(String(a.last))).slice(0, 1000);
  });

  // "What actually happened": events of the object and everything it owns, in time order.
  app.get('/timeline', async (req: any) => {
    const r = await gvr(req.query);
    const snap = await snapshot(['pods', 'replicasets', 'deployments', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs'], req.query.namespace);
    const g = buildGraph(snap.s);
    const root = nid(r.kind, r.namespaced ? req.query.namespace : undefined, req.query.name);
    const ids = new Set([root]); let grew = true;
    while (grew) { grew = false; for (const e of g.edges) if ((e.rel === 'controls' || e.rel === 'owns') && ids.has(e.from) && !ids.has(e.to)) { ids.add(e.to); grew = true; } }
    const objs = g.nodes.filter((n) => ids.has(n.id));
    const evs = objs.flatMap((o) => eventsFor(snap.events, o.kind, o.namespace, o.name));
    return { objects: objs, events: evs.sort((a, b) => String(a.last).localeCompare(String(b.last))) };
  });

  // ── relations / network / diagnosis
  app.get('/graph', async (req: any) => {
    const snap = await snapshot(SNAP_ALL, req.query.namespace || null);
    const g = buildGraph(snap.s);
    const out = req.query.focus ? neighborhood(g, req.query.focus, Math.min(+req.query.depth || 2, 5)) : g;
    return { ...out, unavailable: snap.unavailable, truncated: false };
  });
  app.get('/network', async (req: any) => {
    const snap = await snapshot(['nodes', 'pods', 'services', 'endpointslices', 'networkpolicies', 'namespaces', 'configmaps'], req.query.namespace || null);
    let domainCms = snap.s.configmaps ?? [];
    if (req.query.namespace && req.query.namespace !== 'kube-system') { try { domainCms = (await kget('/api/v1/namespaces/kube-system/configmaps')).items; } catch { domainCms = []; } }
    const domain = detectClusterDomain(domainCms);
    let serviceCIDRs: string[] | null = null;
    try { serviceCIDRs = (await kget('/apis/networking.k8s.io/v1/servicecidrs')).items.flatMap((c: any) => c.spec?.cidrs ?? []); } catch {}
    const net = buildNetwork(snap.s, { clusterDomain: domain.domain, serviceCIDRs });
    return { ...net, domainEvidence: domain.evidence, cni: cniCache ?? null, paths: Object.fromEntries(net.services.map((s) => [`${s.namespace}/${s.name}`, accessPath(s)])), unavailable: snap.unavailable };
  });
  // Pod → Service request path from real objects (DNS, DNAT, CNI, NetworkPolicy). Explanation, not a capture.
  app.get('/trace', async (req: any) => {
    const [sns, sname] = String(req.query.src ?? '').split('/'); const [tns, tname] = String(req.query.svc ?? '').split('/');
    if (!sname || !tname) return { error: 'src=<ns>/<pod>, svc=<ns>/<service> 필요' };
    const snap = await snapshot(['pods', 'services', 'endpointslices', 'networkpolicies', 'namespaces', 'nodes', 'daemonsets', 'configmaps'], null);
    const nsLabels = Object.fromEntries((snap.s.namespaces ?? []).map((n: any) => [n.metadata.name, n.metadata.labels ?? {}]));
    const kp = detectKubeProxy(snap.s.daemonsets ?? [], snap.s.configmaps ?? []);
    const ctx = { domain: detectClusterDomain(snap.s.configmaps ?? []).domain, proxyMode: kp.mode, proxyPresent: kp.present, cni: cniCache?.name ?? null, nsLabels };
    return { ...tracePath(snap.s, { namespace: sns, name: sname }, { namespace: tns, name: tname }, ctx, { port: req.query.port ? +req.query.port : undefined, endpoint: req.query.endpoint || undefined }), unavailable: snap.unavailable };
  });
  app.post('/netpol/simulate', async (req: any) => {
    const { src, dst, port, protocol } = req.body ?? {};
    const [a, b, nps, nss] = await Promise.all([kget(`/api/v1/namespaces/${src.namespace}/pods/${src.name}`), kget(`/api/v1/namespaces/${dst.namespace}/pods/${dst.name}`), kget('/apis/networking.k8s.io/v1/networkpolicies'), kget('/api/v1/namespaces')]);
    const nsLabels = Object.fromEntries(nss.items.map((n: any) => [n.metadata.name, n.metadata.labels ?? {}]));
    return { verdict: evaluateTraffic(nps.items, nsLabels, a, b, port ? +port : undefined, protocol || 'TCP'), enforcement: cniCache ?? null };
  });
  // derived connectivity between the pods of one namespace (port-agnostic: "any port allowed?")
  app.get('/netpol/matrix', async (req: any) => {
    const ns = String(req.query.namespace || 'default');
    const [pods, nps, nss] = await Promise.all([kget(`/api/v1/namespaces/${encodeURIComponent(ns)}/pods`), kget('/apis/networking.k8s.io/v1/networkpolicies'), kget('/api/v1/namespaces')]);
    const nsLabels = Object.fromEntries(nss.items.map((n: any) => [n.metadata.name, n.metadata.labels ?? {}]));
    const list = pods.items.filter((p: any) => p.status?.podIP && !p.spec?.hostNetwork).slice(0, 30); // shortcut: 30×30 cap keeps the table readable; add paging if asked
    return { namespace: ns, pods: list.map((p: any) => p.metadata.name), truncated: pods.items.length > list.length, policies: nps.items.filter((x: any) => x.metadata.namespace === ns).map((x: any) => x.metadata.name),
      cells: list.map((a: any) => list.map((b: any) => (a === b ? null : evaluateTraffic(nps.items, nsLabels, a, b).allowed))), enforcement: cniCache ?? null };
  });
  app.get('/rbac/graph', async (req: any) => {
    const ns = req.query.namespace ? String(req.query.namespace) : null;
    const get = (path: string) => kget(path).then((r: any) => r.items, (e: any) => { unavailable.push(path.split('/').at(-1)!); if (e?.status !== 403) throw e; return []; });
    const unavailable: string[] = [];
    const base = '/apis/rbac.authorization.k8s.io/v1';
    const [roles, clusterroles, rolebindings, clusterrolebindings] = await Promise.all([get(ns ? `${base}/namespaces/${encodeURIComponent(ns)}/roles` : `${base}/roles`), get(`${base}/clusterroles`), get(ns ? `${base}/namespaces/${encodeURIComponent(ns)}/rolebindings` : `${base}/rolebindings`), get(`${base}/clusterrolebindings`)]);
    return { ...rbacGraph({ roles, clusterroles, rolebindings, clusterrolebindings }, ns), unavailable };
  });
  app.get('/diagnose', async (req: any) => {
    const snap = await snapshot(['nodes', 'pods', 'deployments', 'statefulsets', 'daemonsets', 'jobs', 'services', 'endpointslices', 'persistentvolumeclaims', 'storageclasses', 'configmaps', 'secrets', 'networkpolicies'], req.query.namespace || null);
    return { findings: diagnose({ s: snap.s, events: snap.events, cni: cniCache }), unavailable: snap.unavailable, eventCount: snap.events.length, retainedEvents: snap.events.filter((e: any) => e.retained).length };
  });

  // ── permissions
  app.get('/permissions', async (req: any) => {
    const r = await kreq({ method: 'POST', path: '/apis/authorization.k8s.io/v1/selfsubjectrulesreviews', body: { apiVersion: 'authorization.k8s.io/v1', kind: 'SelfSubjectRulesReview', spec: { namespace: req.query.namespace || 'default' } } });
    return r.data.status;
  });
  app.post('/access-review', async (req: any) => {
    const { user, groups, verb, group, resource, namespace, name, subresource } = req.body ?? {};
    const attrs = { verb, group: group ?? '', resource, namespace: namespace || undefined, name: name || undefined, subresource: subresource || undefined };
    const r = user
      ? await kreq({ method: 'POST', path: '/apis/authorization.k8s.io/v1/subjectaccessreviews', body: { apiVersion: 'authorization.k8s.io/v1', kind: 'SubjectAccessReview', spec: { user, groups: groups ?? [], resourceAttributes: attrs } } })
      : await kreq({ method: 'POST', path: '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', body: { apiVersion: 'authorization.k8s.io/v1', kind: 'SelfSubjectAccessReview', spec: { resourceAttributes: attrs } } });
    return r.data.status;
  });

  // ── writes
  app.post('/apply', async (req: any) => {
    const { yaml, dryRun, force } = req.body ?? {};
    const docs = YAML.parseAllDocuments(String(yaml ?? ''));
    const errs = docs.flatMap((d) => d.errors.map((e) => e.message));
    if (errs.length) throw new HttpError(422, 'yaml_invalid', `YAML 오류: ${errs.join('; ')}`);
    const objs = docs.map((d) => d.toJS()).filter(Boolean);
    if (!objs.length) throw new HttpError(422, 'yaml_empty', '적용할 문서가 없습니다.');
    const d = await discover();
    const results: any[] = [];
    for (const o of objs) {
      if (!o.apiVersion || !o.kind || !o.metadata?.name) throw new HttpError(422, 'invalid', 'apiVersion, kind, metadata.name이 필요합니다.');
      const [g, v] = o.apiVersion.includes('/') ? o.apiVersion.split('/') : ['', o.apiVersion];
      const r = d.resources.find((x) => x.group === g && x.kind === o.kind && x.version === v) ?? d.resources.find((x) => x.group === g && x.kind === o.kind);
      if (!r) throw new HttpError(404, 'not_served', `${o.apiVersion} ${o.kind}를 이 클러스터가 제공하지 않습니다.`);
      if (o.kind === 'Secret' && JSON.stringify(o.data ?? {}).includes('<masked')) throw new HttpError(422, 'masked_secret', '마스킹된 Secret 값(<masked…>)이 포함되어 있습니다. 실제 값을 입력하거나 data 필드를 지우세요.');
      const ns = r.namespaced ? (o.metadata.namespace ?? req.body.namespace ?? 'default') : null;
      if (ns) o.metadata.namespace = ns;
      const path = resourcePath(r, ns, o.metadata.name);
      const target = `${o.kind} ${ns ? ns + '/' : ''}${o.metadata.name}`;
      const res: any = await mutate({ action: dryRun ? 'apply.dry-run' : 'apply', target, dryRun, confirmNeeded: impactConfirm(r, ns, o.metadata.name), confirm: req.body.confirm, fn: async () => {
        let current: any = null; try { current = await kget(path); } catch (e: any) { if (e.status !== 404) throw e; }
        const out = await kreq({ method: 'PATCH', path, body: JSON.stringify(o), contentType: 'application/apply-patch+yaml', query: { fieldManager: FIELD_MANAGER, force: force ? 'true' : undefined, dryRun: dryRun ? 'All' : undefined } });
        const before = current ? YAML.stringify(stripForDiff(maskSecret({ ...current, kind: r.kind }))) : '';
        const after = YAML.stringify(stripForDiff(maskSecret({ ...out.data, kind: r.kind })));
        return { target, created: !current, diff: lineDiff(before, after), warnings: out.warnings, object: maskSecret({ ...out.data, kind: r.kind }) };
      } });
      results.push({ ...res, kubectl: kubectlFor(dryRun ? 'dry-run' : 'apply', { kind: r.kind, name: o.metadata.name, namespace: ns }) });
    }
    return { dryRun: !!dryRun, results };
  });

  app.post('/delete', async (req: any) => {
    const r = await gvr(req.body); const { namespace, name, dryRun, confirm } = req.body;
    const target = `${r.kind} ${r.namespaced ? namespace + '/' : ''}${name}`;
    const out = await mutate({ action: 'delete', target, dryRun, confirmNeeded: name, confirm, fn: () => kreq({ method: 'DELETE', path: resourcePath(r, namespace, name), query: { dryRun: dryRun ? 'All' : undefined, propagationPolicy: 'Background' } }) });
    return { warnings: out.warnings, kubectl: kubectlFor('delete', { kind: r.kind, name, namespace }) };
  });

  app.post('/action/scale', async (req: any) => {
    const r = await gvr(req.body); const { namespace, name, replicas, dryRun, confirm } = req.body;
    if (!Number.isInteger(replicas) || replicas < 0) throw new HttpError(422, 'invalid', 'replicas는 0 이상의 정수여야 합니다.');
    const out = await mutate({ action: 'scale', target: `${r.kind} ${namespace}/${name} → ${replicas}`, dryRun, confirmNeeded: replicas === 0 ? name : impactConfirm(r, namespace, name), confirm,
      fn: () => kreq({ method: 'PATCH', path: resourcePath(r, namespace, name) + '/scale', body: { spec: { replicas } }, contentType: 'application/merge-patch+json', query: { fieldManager: FIELD_MANAGER, dryRun: dryRun ? 'All' : undefined } }) });
    return { warnings: out.warnings, kubectl: kubectlFor('scale', { kind: r.kind, name, namespace, replicas }) };
  });
  app.post('/action/restart', async (req: any) => {
    const r = await gvr(req.body); const { namespace, name, dryRun, confirm } = req.body;
    if (!['Deployment', 'StatefulSet', 'DaemonSet'].includes(r.kind)) throw new HttpError(422, 'unsupported', `${r.kind}는 rollout restart를 지원하지 않습니다.`);
    const out = await mutate({ action: 'restart', target: `${r.kind} ${namespace}/${name}`, dryRun, confirmNeeded: impactConfirm(r, namespace, name), confirm,
      fn: () => kreq({ method: 'PATCH', path: resourcePath(r, namespace, name), body: restartPatch(), contentType: 'application/strategic-merge-patch+json', query: { fieldManager: FIELD_MANAGER, dryRun: dryRun ? 'All' : undefined } }) });
    return { warnings: out.warnings, kubectl: kubectlFor('restart', { kind: r.kind, name, namespace }) };
  });
  app.get('/history', async (req: any) => {
    const { namespace, name } = req.query;
    const [dep, rss] = await Promise.all([kget(`/apis/apps/v1/namespaces/${namespace}/deployments/${name}`), kget(`/apis/apps/v1/namespaces/${namespace}/replicasets`)]);
    return { revisionHistoryLimit: dep.spec?.revisionHistoryLimit ?? 10, current: +(dep.metadata.annotations?.['deployment.kubernetes.io/revision'] ?? 0), history: deploymentHistory(dep, rss.items).map(({ rs, ...h }) => h) };
  });
  app.post('/action/rollback', async (req: any) => {
    const { namespace, name, revision, dryRun, confirm } = req.body;
    const out = await mutate({ action: 'rollback', target: `Deployment ${namespace}/${name}${revision ? ` → rev ${revision}` : ''}`, dryRun, confirmNeeded: SYSTEM_NS.has(namespace) ? name : null, confirm, fn: async () => {
      const [dep, rss] = await Promise.all([kget(`/apis/apps/v1/namespaces/${namespace}/deployments/${name}`), kget(`/apis/apps/v1/namespaces/${namespace}/replicasets`)]);
      const p = rollbackPatch(dep, rss.items, revision ? +revision : undefined);
      const res = await kreq({ method: 'PATCH', path: `/apis/apps/v1/namespaces/${namespace}/deployments/${name}`, body: p.patch, contentType: 'application/json-patch+json', query: { fieldManager: FIELD_MANAGER, dryRun: dryRun ? 'All' : undefined } });
      return { ...res, revision: p.revision };
    } });
    return { revision: out.revision, warnings: out.warnings, kubectl: kubectlFor('rollback', { kind: 'Deployment', name, namespace, revision }) };
  });

  app.post('/action/cordon', async (req: any) => {
    const { name, on, dryRun } = req.body;
    const out = await mutate({ action: on ? 'cordon' : 'uncordon', target: `Node ${name}`, dryRun,
      fn: () => kreq({ method: 'PATCH', path: `/api/v1/nodes/${encodeURIComponent(name)}`, body: { spec: { unschedulable: on ? true : null } }, contentType: 'application/merge-patch+json', query: { fieldManager: FIELD_MANAGER, dryRun: dryRun ? 'All' : undefined } }) });
    return { warnings: out.warnings, kubectl: kubectlFor(on ? 'cordon' : 'uncordon', { kind: 'Node', name }) };
  });
  app.post('/drain/plan', async (req: any) => {
    const { name, opts } = req.body;
    const [pods, pdbs] = await Promise.all([kget('/api/v1/pods', { fieldSelector: `spec.nodeName=${name}` }), kget('/apis/policy/v1/poddisruptionbudgets')]);
    return { ...planDrain(name, pods.items, pdbs.items, opts as DrainOpts), kubectl: kubectlFor('drain', { kind: 'Node', name, opts }) };
  });
  app.post('/drain', async (req: any) => {
    const { name, opts, confirm } = req.body;
    return mutate({ action: 'drain', target: `Node ${name}`, confirmNeeded: name, confirm, fn: async () => {
      const [pods, pdbs] = await Promise.all([kget('/api/v1/pods', { fieldSelector: `spec.nodeName=${name}` }), kget('/apis/policy/v1/poddisruptionbudgets')]);
      const plan = planDrain(name, pods.items, pdbs.items, opts as DrainOpts);
      if (plan.blocked) throw new HttpError(409, 'drain_blocked', `진행할 수 없는 Pod ${plan.blocked}개가 있습니다. 미리보기에서 옵션을 확인하세요.`);
      await kreq({ method: 'PATCH', path: `/api/v1/nodes/${encodeURIComponent(name)}`, body: { spec: { unschedulable: true } }, contentType: 'application/merge-patch+json', query: { fieldManager: FIELD_MANAGER } });
      const results: any[] = [];
      for (const it of plan.items.filter((i) => i.action === 'evict')) {
        try { await kreq({ method: 'POST', path: `/api/v1/namespaces/${it.namespace}/pods/${it.name}/eviction`, body: evictionBody(it.namespace, it.name) }); results.push({ ...it, result: 'evicted' }); }
        catch (e: any) { results.push({ ...it, result: e.status === 429 ? 'pdb_blocked' : 'error', message: e.message }); }
      }
      return { cordoned: true, results, warnings: [] };
    } });
  });
  app.get('/daemonset-placement', async (req: any) => {
    const { namespace, name } = req.query;
    const [ds, nodes, pods] = await Promise.all([kget(`/apis/apps/v1/namespaces/${namespace}/daemonsets/${name}`), kget('/api/v1/nodes'), kget(`/api/v1/namespaces/${namespace}/pods`)]);
    return daemonSetPlacement(ds, nodes.items, pods.items);
  });

  // ── logs (streamed). https://kubernetes.io/docs/reference/kubernetes-api/workload-resources/pod-v1/#get-read-log-of-the-specified-pod
  // ── exec / connectivity / port-forward (admin mode, audited; output is never written to the audit log)
  const runnablePod = async (ns: string, name: string, container?: string) => {
    if (!ns || !name) throw new HttpError(400, 'bad_request', 'namespace와 name이 필요합니다');
    const pod = await kget(`/api/v1/namespaces/${encodeURIComponent(ns)}/pods/${encodeURIComponent(name)}`);
    if (pod.status?.phase !== 'Running') throw new HttpError(409, 'not_running', `Pod가 Running이 아닙니다 (현재 ${pod.status?.phase}). 실행 중인 컨테이너에서만 명령을 실행할 수 있습니다.`);
    const names = (pod.spec?.containers ?? []).map((c: any) => c.name);
    const c = container || names[0];
    if (!names.includes(c)) throw new HttpError(400, 'bad_container', `컨테이너 ${c}가 없습니다 (있는 것: ${names.join(', ')})`);
    return c;
  };
  app.post('/exec', async (req: any) => {
    const { namespace, name, container, command, confirm } = req.body ?? {};
    if (!Array.isArray(command) || !command.length || command.some((x: any) => typeof x !== 'string') || command.join(' ').length > 2000) throw new HttpError(400, 'bad_command', 'command는 문자열 배열이어야 합니다 (최대 2000자)');
    const c = await runnablePod(namespace, name, container);
    return mutate({ action: 'pod.exec', target: `Pod ${namespace}/${name} [${c}] $ ${command.join(' ').slice(0, 200)}`, confirmNeeded: namespace === 'kube-system' ? name : null, confirm,
      fn: async () => ({ container: c, ...(await execOnce(namespace, name, c, command)) }) });
  });
  app.post('/netcheck', async (req: any) => {
    const { src, host, port } = req.body ?? {};
    const c = await runnablePod(src?.namespace, src?.name, src?.container);
    let script: string[]; try { script = probeScript(String(host ?? ''), Number(port)); } catch (e: any) { throw new HttpError(400, 'bad_target', e.message); }
    return mutate({ action: 'pod.netcheck', target: `Pod ${src.namespace}/${src.name} → ${host}:${port}`, confirmNeeded: src.namespace === 'kube-system' ? src.name : null, confirm: req.body?.confirm,
      fn: async () => { const r = await execOnce(src.namespace, src.name, c, script, 12000); return { container: c, host, port: Number(port), ms: r.ms, ...parseProbe(r) }; } });
  });
  app.get('/portforwards', async () => ({ forwards: listForwards() }));
  app.post('/portforward', async (req: any) => {
    const { namespace, name, port } = req.body ?? {};
    const p = Number(port); if (!Number.isInteger(p) || p < 1 || p > 65535) throw new HttpError(400, 'bad_port', '포트는 1–65535 정수여야 합니다');
    await runnablePod(namespace, name);
    return mutate({ action: 'pod.portforward', target: `Pod ${namespace}/${name}:${p} → 127.0.0.1`, fn: () => startForward(namespace, name, p) });
  });
  app.post('/portforward/stop', async (req: any) => {
    const ok = stopForward(String(req.body?.id ?? ''));
    audit({ action: 'pod.portforward.stop', target: String(req.body?.id), result: ok ? 'ok' : 'error', identity, context: configInfo().current });
    return { ok };
  });
  app.get('/logs', async (req: any, reply: FastifyReply) => {
    const { namespace, name, container, previous, follow, tailLines } = req.query;
    const up = await kstream({ path: `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(name)}/log`, query: { container, previous: previous === '1' ? 'true' : undefined, follow: follow === '1' ? 'true' : undefined, tailLines: tailLines || 500, timestamps: 'true' }, accept: '*/*' });
    reply.raw.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    req.raw.on('close', () => up.destroy());
    up.pipe(reply.raw);
    return reply;
  });
  // Node log query (kubelet /logs, Stable in v1.36; needs enableSystemLogHandler + enableSystemLogQuery).
  app.get('/node-logs', async (req: any) => {
    const { node, query, tailLines, pattern } = req.query;
    try {
      const r = await kreq({ path: `/api/v1/nodes/${encodeURIComponent(node)}/proxy/logs/`, query: { query: query || 'kubelet', tailLines: tailLines || 300, pattern }, accept: '*/*', timeoutMs: 20000 });
      return { ok: true, text: String(r.data), kubectl: kubectlFor('node-logs', { kind: 'Node', name: node, opts: { query } }) };
    } catch (e: any) {
      return { ok: false, error: e.kind ?? 'error', status: e.status, message: e.message, kubectl: kubectlFor('node-logs', { kind: 'Node', name: node, opts: { query } }),
        hint: e.status === 403 ? '노드 proxy(nodes/proxy) 권한이 없습니다.' : 'kubelet 설정에서 enableSystemLogHandler: true 와 enableSystemLogQuery: true (v1.36 미만은 NodeLogQuery 기능 게이트도)가 필요합니다.' };
    }
  });

  // ── metrics (metrics.k8s.io v1 → v1beta1)
  app.get('/metrics', async (req: any) => {
    const d = await discover(); const g = d.groups.find((x) => x.name === 'metrics.k8s.io');
    if (!g) return { available: false, reason: 'metrics.k8s.io API 미설치 (metrics-server 등 구현체 필요)' };
    const v = g.versions.includes('v1') ? 'v1' : g.preferred;
    try {
      const [nodes, pods] = await Promise.all([kget(`/apis/metrics.k8s.io/${v}/nodes`), kget(req.query.namespace ? `/apis/metrics.k8s.io/${v}/namespaces/${req.query.namespace}/pods` : `/apis/metrics.k8s.io/${v}/pods`)]);
      return { available: true, version: v, nodes: nodes.items, pods: pods.items };
    } catch (e: any) { return { available: false, version: v, reason: `metrics.k8s.io/${v} 응답 실패: ${e.message}` }; }
  });

  // ── watch → Server-Sent Events. Handles bookmarks, reconnect from last RV, and 410 Gone (re-list).
  // https://kubernetes.io/docs/reference/using-api/api-concepts/#efficient-detection-of-changes
  app.get('/watch', async (req: any, reply: FastifyReply) => {
    const r = await gvr(req.query); const ns = r.namespaced ? req.query.namespace || null : null;
    const path = resourcePath(r, ns);
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    const send = (o: any) => reply.raw.write(`data: ${JSON.stringify(o)}\n\n`);
    let closed = false; let up: any = null; let rv: string | undefined = req.query.resourceVersion;
    req.raw.on('close', () => { closed = true; up?.destroy(); });
    const relist = async () => { const l = await kget(path, { limit: 1 }); rv = l.metadata?.resourceVersion; send({ type: 'RESYNC', resourceVersion: rv }); };
    (async () => {
      if (!rv) await relist().catch((e) => send({ type: 'ERROR', message: e.message }));
      while (!closed) {
        try {
          up = await kstream({ path, query: { watch: 1, resourceVersion: rv, allowWatchBookmarks: 'true', timeoutSeconds: 240 } });
          let buf = '';
          await new Promise<void>((resolve) => {
            up.on('data', (c: Buffer) => {
              buf += c.toString('utf8'); let i;
              while ((i = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue;
                const ev = JSON.parse(line);
                if (ev.type === 'ERROR' && ev.object?.code === 410) { rv = undefined; up.destroy(); break; }
                rv = ev.object?.metadata?.resourceVersion ?? rv;
                if (ev.type === 'BOOKMARK') continue;
                send({ type: ev.type, name: ev.object?.metadata?.name, namespace: ev.object?.metadata?.namespace, resourceVersion: rv });
              }
            });
            up.on('end', resolve); up.on('close', resolve); up.on('error', resolve);
          });
          if (!rv && !closed) await relist();
        } catch (e: any) {
          if (e.status === 410) { await relist().catch(() => {}); continue; }
          send({ type: 'ERROR', message: e.message, error: e.kind });
          await new Promise((res) => setTimeout(res, 3000));
        }
      }
    })();
    return reply;
  });
}
