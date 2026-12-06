import { WebSocketServer } from 'ws';
// Minimal fake Kubernetes API server over the SAMPLE fixture. For UI/integration tests only —
// it implements the REST shapes KAC uses, not Kubernetes behaviour (no controllers run).
// FAKE_READONLY=1 → the credential can only get/list/watch (to test permission handling).
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { KINDS } from '../../packages/core/kinds.ts';
import { sampleCluster } from './sample-cluster.ts';

type Res = { group: string; version: string; resource: string; kind: string; namespaced: boolean };
const NOT_INSTALLED = new Set(['gateway.networking.k8s.io']);
const SERVED: Res[] = [
  ...KINDS.filter((k) => !NOT_INSTALLED.has(k.group) && k.kind !== 'Event').map((k) => ({ group: k.group, version: k.version, resource: k.resource, kind: k.kind, namespaced: k.namespaced })),
  { group: 'events.k8s.io', version: 'v1', resource: 'events', kind: 'Event', namespaced: true },
  { group: '', version: 'v1', resource: 'events', kind: 'Event', namespaced: true },
];
const VERBS = ['create', 'delete', 'deletecollection', 'get', 'list', 'patch', 'update', 'watch'];

const status = (code: number, reason: string, message: string) => ({ kind: 'Status', apiVersion: 'v1', status: 'Failure', code, reason, message });
const deepMerge = (a: any, b: any): any => {
  if (Array.isArray(b) || typeof b !== 'object' || b === null || typeof a !== 'object' || a === null || Array.isArray(a)) return structuredClone(b);
  const o = { ...a };
  for (const [k, v] of Object.entries(b)) { if (v === null) delete o[k]; else o[k] = deepMerge(a[k], v); }
  return o;
};

export function startFake(port = 0, opts: { readonly?: boolean } = {}) {
  const c = sampleCluster();
  const store: Record<string, any[]> = c.objects;
  store.events = store.events ?? [];
  let rv = 5000;
  const bus = new EventEmitter(); bus.setMaxListeners(100);
  const readonly = opts.readonly ?? process.env.FAKE_READONLY === '1';
  const keyOf = (r: Res) => r.resource;
  const list = (r: Res) => (r.group === '' && r.resource === 'events' ? [] : (store[keyOf(r)] ??= []));

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url!, 'http://x'); const p = u.pathname.replace(/\/$/, '') || '/';
    const chunks: Buffer[] = []; for await (const ch of req) chunks.push(ch as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8'); const body = raw ? JSON.parse(raw) : null;
    const send = (code: number, o: any, headers: Record<string, string> = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(o)); };
    const text = (code: number, t: string) => { res.writeHead(code, { 'Content-Type': 'text/plain' }); res.end(t); };

    // discovery & health
    if (p === '/version') return send(200, c.version);
    if (p === '/readyz') return text(200, c.readyz);
    if (p === '/api') return send(200, { kind: 'APIVersions', versions: ['v1'] });
    const resList = (g: string, v: string) => ({ kind: 'APIResourceList', groupVersion: g ? `${g}/${v}` : v, resources: SERVED.filter((r) => r.group === g && r.version === v).map((r) => ({ name: r.resource, kind: r.kind, namespaced: r.namespaced, verbs: VERBS })).concat(g === 'apps' ? SERVED.filter((r) => r.group === 'apps' && ['deployments', 'statefulsets', 'replicasets'].includes(r.resource)).map((r) => ({ name: `${r.resource}/scale`, kind: 'Scale', namespaced: true, verbs: ['get', 'patch'] })) : []) });
    if (p === '/api/v1') return send(200, resList('', 'v1'));
    const groups = [...new Set(SERVED.filter((r) => r.group).map((r) => `${r.group}|${r.version}`))].map((x) => x.split('|'));
    if (p === '/apis') return send(200, { kind: 'APIGroupList', groups: [...new Set(groups.map((g) => g[0]))].map((g) => ({ name: g, versions: groups.filter((x) => x[0] === g).map((x) => ({ groupVersion: `${g}/${x[1]}`, version: x[1] })), preferredVersion: { groupVersion: `${g}/${groups.find((x) => x[0] === g)![1]}`, version: groups.find((x) => x[0] === g)![1] } })) });
    let m = /^\/apis\/([^/]+)\/([^/]+)$/.exec(p);
    if (m) return SERVED.some((r) => r.group === m![1]) ? send(200, resList(m[1], m[2])) : send(404, status(404, 'NotFound', 'the server could not find the requested resource'));

    // auth reviews
    if (p === '/apis/authentication.k8s.io/v1/selfsubjectreviews') return send(201, { ...body, status: { userInfo: { username: readonly ? 'sample-viewer' : 'sample-admin', groups: readonly ? ['viewers'] : ['system:masters'] } } });
    if (p === '/apis/authorization.k8s.io/v1/selfsubjectrulesreviews') return send(201, { ...body, status: { resourceRules: [{ verbs: readonly ? ['get', 'list', 'watch'] : ['*'], apiGroups: ['*'], resources: ['*'] }], nonResourceRules: [{ verbs: ['get'], nonResourceURLs: ['*'] }], incomplete: false } });
    if (/accessreviews$/.test(p)) { const v = body?.spec?.resourceAttributes?.verb; const ok = !readonly || ['get', 'list', 'watch'].includes(v); return send(201, { ...body, status: { allowed: ok, reason: ok ? 'sample: allowed' : 'sample: read-only credential' } }); }

    // node log query: disabled in the sample to exercise the guidance path
    if (/^\/api\/v1\/nodes\/[^/]+\/proxy\/logs$/.test(p)) return send(404, status(404, 'NotFound', 'the server could not find the requested resource'));

    // resource paths
    m = /^\/(?:api\/(v1)|apis\/([^/]+)\/([^/]+))(?:\/namespaces\/([^/]+))?\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(p);
    if (!m) return send(404, status(404, 'NotFound', 'the server could not find the requested resource'));
    const [, coreV, g, gv, ns, resource, name, sub] = m;
    const group = coreV ? '' : g; const version = coreV ?? gv;
    const r = SERVED.find((x) => x.group === group && x.version === version && x.resource === resource);
    if (!r) return send(404, status(404, 'NotFound', `the server could not find the requested resource (${resource})`));
    const items = list(r);
    const find = () => items.find((o) => o.metadata.name === name && (!r.namespaced || o.metadata.namespace === ns));
    const write = req.method !== 'GET';
    const dry = u.searchParams.get('dryRun') === 'All';
    if (write && readonly) return send(403, status(403, 'Forbidden', `${resource} is forbidden: User "sample-viewer" cannot ${req.method?.toLowerCase()} resource "${resource}" in API group "${group}"${ns ? ` in the namespace "${ns}"` : ''}`));
    const warn: Record<string, string> = ns === 'kac-demo' && write && ['pods', 'deployments', 'statefulsets', 'daemonsets', 'jobs'].includes(resource) ? { Warning: '299 - "would violate PodSecurity \\"restricted:latest\\": allowPrivilegeEscalation != false (container must set securityContext.allowPrivilegeEscalation=false)"' } : {};
    const emit = (type: string, o: any) => bus.emit('ev', { type, r, o });

    if (req.method === 'GET' && !name) {
      if (u.searchParams.get('watch')) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' });
        const on = (e: any) => { if (e.r === r && (!ns || e.o.metadata.namespace === ns)) res.write(JSON.stringify({ type: e.type, object: e.o }) + '\n'); };
        bus.on('ev', on);
        const bm = setInterval(() => res.write(JSON.stringify({ type: 'BOOKMARK', object: { kind: r.kind, metadata: { resourceVersion: String(rv) } } }) + '\n'), 10000);
        const t = setTimeout(() => res.end(), (+u.searchParams.get('timeoutSeconds')! || 240) * 1000);
        req.on('close', () => { bus.off('ev', on); clearInterval(bm); clearTimeout(t); });
        return;
      }
      let out = items.filter((o) => !r.namespaced || !ns || o.metadata.namespace === ns);
      const fs = u.searchParams.get('fieldSelector'); const nn = fs && /spec\.nodeName=([^,]+)/.exec(fs);
      if (nn) out = out.filter((o) => o.spec?.nodeName === nn[1]);
      const ls = u.searchParams.get('labelSelector');
      if (ls) out = out.filter((o) => ls.split(',').every((kv) => { const [k, v] = kv.split('='); return v === undefined ? k in (o.metadata.labels ?? {}) : o.metadata.labels?.[k] === v; }));
      return send(200, { kind: `${r.kind}List`, apiVersion: group ? `${group}/${version}` : 'v1', metadata: { resourceVersion: String(rv) }, items: out });
    }

    if (sub === 'log') {
      const o = find(); if (!o) return send(404, status(404, 'NotFound', `pods "${name}" not found`));
      const prev = u.searchParams.get('previous') === 'true';
      const lines = prev ? ['2026-12-06T07:58:01Z starting', '2026-12-06T07:58:01Z fatal: config not found', '2026-12-06T07:58:01Z exit 1'] : o.status?.containerStatuses?.[0]?.state?.running ? ['2026-12-06T07:10:00Z [sample] 10.244.2.1 - - "GET / HTTP/1.1" 200 615', '2026-12-06T07:10:05Z [sample] 10.244.3.1 - - "GET /healthz HTTP/1.1" 200 2'] : [];
      if (!lines.length) return send(400, status(400, 'BadRequest', `container "${o.spec.containers[0].name}" in pod "${name}" is waiting to start: ${o.status?.containerStatuses?.[0]?.state?.waiting?.reason ?? 'ContainerCreating'}`));
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.write(lines.join('\n') + '\n');
      if (u.searchParams.get('follow') === 'true') { const t = setInterval(() => res.write(`${new Date().toISOString()} [sample] heartbeat\n`), 2000); req.on('close', () => clearInterval(t)); return; }
      return res.end();
    }
    if (sub === 'eviction' && req.method === 'POST') {
      const o = find(); if (!o) return send(404, status(404, 'NotFound', `pods "${name}" not found`));
      const pdb = (store.poddisruptionbudgets ?? []).find((b) => b.metadata.namespace === ns && Object.entries(b.spec.selector.matchLabels ?? {}).every(([k, v]) => o.metadata.labels?.[k] === v));
      if (pdb && pdb.status.disruptionsAllowed < 1) return send(429, status(429, 'TooManyRequests', 'Cannot evict pod as it would violate the pod\'s disruption budget.'));
      if (pdb) pdb.status.disruptionsAllowed--;
      items.splice(items.indexOf(o), 1); rv++; emit('DELETED', o);
      return send(201, { kind: 'Status', status: 'Success' });
    }
    if (sub === 'scale' && req.method === 'PATCH') {
      const o = find(); if (!o) return send(404, status(404, 'NotFound', `${resource} "${name}" not found`));
      if (!dry) { o.spec.replicas = body.spec.replicas; o.metadata.resourceVersion = String(++rv); emit('MODIFIED', o); }
      return send(200, { kind: 'Scale', apiVersion: 'autoscaling/v1', metadata: { name, namespace: ns }, spec: { replicas: body.spec.replicas }, status: { replicas: o.status?.replicas ?? 0 } }, warn);
    }
    if (req.method === 'GET') { const o = find(); return o ? send(200, o) : send(404, status(404, 'NotFound', `${resource}${group ? '.' + group : ''} "${name}" not found`)); }
    if (req.method === 'DELETE') {
      const o = find(); if (!o) return send(404, status(404, 'NotFound', `${resource} "${name}" not found`));
      if (!dry) { items.splice(items.indexOf(o), 1); rv++; emit('DELETED', o); }
      return send(200, o, warn);
    }
    if (req.method === 'PATCH') {
      const ct = req.headers['content-type'] ?? '';
      const cur = find();
      let next: any;
      if (ct.startsWith('application/apply-patch')) {
        if (!body.metadata?.name) return send(422, status(422, 'Invalid', 'metadata.name: Required value'));
        next = cur ? deepMerge(cur, body) : { ...body, metadata: { ...body.metadata, uid: `uid-new-${rv}`, creationTimestamp: new Date().toISOString() } };
      } else {
        if (!cur) return send(404, status(404, 'NotFound', `${resource} "${name}" not found`));
        if (ct.startsWith('application/json-patch')) { next = structuredClone(cur); for (const op of body) { const parts = op.path.split('/').slice(1); let t = next; for (const k of parts.slice(0, -1)) t = t[k]; t[parts.at(-1)] = op.value; } }
        else next = deepMerge(cur, body);
      }
      next.metadata.resourceVersion = String(dry ? rv : ++rv);
      if (!dry) { if (cur) items[items.indexOf(cur)] = next; else items.push(next); emit(cur ? 'MODIFIED' : 'ADDED', next); }
      return send(cur ? 200 : 201, next, warn);
    }
    return send(405, status(405, 'MethodNotAllowed', 'method not allowed'));
  });
  // pods/exec and pods/portforward over the WebSocket channel protocol (v4.channel.k8s.io): 1-byte channel prefix.
  // Sample behaviour only: a few canned commands, and every forwarded port answers one HTTP response.
  const wss = new WebSocketServer({ noServer: true, handleProtocols: (ps) => (ps.has('v4.channel.k8s.io') ? 'v4.channel.k8s.io' : false) });
  server.on('upgrade', (req, sock, head) => {
    const u = new URL(req.url!, 'http://x'); const m = /^\/api\/v1\/namespaces\/([^/]+)\/pods\/([^/]+)\/(exec|portforward)$/.exec(u.pathname);
    const pod = m && (store.pods ?? []).find((x: any) => x.metadata.namespace === m[1] && x.metadata.name === m[2]);
    if (!m || !pod) { sock.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
    if (readonly) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    wss.handleUpgrade(req, sock, head, (ws) => {
      const frame = (ch: number, data: string | Buffer) => ws.send(Buffer.concat([Buffer.from([ch]), Buffer.isBuffer(data) ? data : Buffer.from(data)]));
      if (m[3] === 'portforward') {
        const port = +(u.searchParams.get('ports') ?? 0); const pb = Buffer.from([port & 255, port >> 8]);
        frame(0, pb); frame(1, pb);
        ws.on('message', (d: Buffer) => { if (d[0] !== 0 || d.length < 2) return; const body = `hello from ${pod.metadata.name}:${port} (샘플)\n`; frame(0, `HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`); setTimeout(() => ws.close(), 20); });
        return;
      }
      const cmd = u.searchParams.getAll('command'); const text = cmd.join(' ');
      const ok = (out: string) => { if (out) frame(1, out); frame(3, JSON.stringify({ metadata: {}, status: 'Success' })); ws.close(); };
      const fail = (code: number, err: string) => { frame(2, err); frame(3, JSON.stringify({ metadata: {}, status: 'Failure', message: `command terminated with non-zero exit code: error executing command [${cmd.join(' ')}], exit code ${code}`, reason: 'NonZeroExitCode', details: { causes: [{ reason: 'ExitCode', message: String(code) }] } })); ws.close(); };
      const ns = pod.metadata.namespace;
      if (text.includes('KAC_PROBE')) return ok(pod.metadata.name === 'locked' || text.includes("H='blocked.") ? 'KAC_PROBE=closed:nc\n' : pod.metadata.name.startsWith('db-') ? 'KAC_PROBE=notool\n' : 'KAC_PROBE=open:nc\n');
      if (cmd[0] === 'hostname') return ok(pod.metadata.name + '\n');
      if (text === 'cat /etc/resolv.conf') return ok(`search ${ns}.svc.cluster.local svc.cluster.local cluster.local\nnameserver 10.96.0.10\noptions ndots:5\n`);
      if (cmd[0] === 'env') return ok(`HOSTNAME=${pod.metadata.name}\nKUBERNETES_SERVICE_HOST=10.96.0.1\nKUBERNETES_SERVICE_PORT=443\nPATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\n`);
      if (cmd[0] === 'ls') return ok('bin\ndev\netc\nhome\nproc\nsys\ntmp\nusr\nvar\n');
      if (cmd[0] === 'false') return fail(1, '');
      return fail(127, `sh: ${cmd[0]}: not found\n`);
    });
  });
  return new Promise<{ port: number; close: () => void }>((resolve) => server.listen(port, '127.0.0.1', () => resolve({ port: (server.address() as any).port, close: () => { wss.close(); server.close(); } })));
}
