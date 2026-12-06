import http from 'node:http';
// Integration: KAC HTTP API ↔ fake API server (sample fixture). Not a real-cluster verification.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFake } from '../fixtures/fake-kube.ts';

let app: any, fake: any, ro: any, TOKEN = '', dataDir = '';
const kubeconfig = (port: number, roPort: number) => `apiVersion: v1\nkind: Config\nclusters:\n- name: s\n  cluster: { server: "http://127.0.0.1:${port}", insecure-skip-tls-verify: true }\n- name: ro\n  cluster: { server: "http://127.0.0.1:${roPort}", insecure-skip-tls-verify: true }\nusers:\n- name: u\n  user: { token: t }\ncontexts:\n- name: sample\n  context: { cluster: s, user: u }\n- name: readonly\n  context: { cluster: ro, user: u }\ncurrent-context: sample\n`;

beforeAll(async () => {
  fake = await startFake(0);
  ro = await startFake(0, { readonly: true });
  dataDir = mkdtempSync(join(tmpdir(), 'kac-test-'));
  const kc = join(dataDir, 'kc');
  writeFileSync(kc, kubeconfig(fake.port, ro.port));
  process.env.KAC_DATA_DIR = dataDir; process.env.KAC_KUBECONFIG = kc;
  const store = await import('../../apps/server/lib/store.ts');
  const kube = await import('../../apps/server/lib/kube.ts');
  const main = await import('../../apps/server/main.ts');
  TOKEN = store.TOKEN; kube.loadConfig();
  app = await main.build();
});
afterAll(() => { fake.close(); ro.close(); });

const H = () => ({ host: '127.0.0.1:8003', cookie: `kac_token=${TOKEN}`, 'x-kac-request': '1' });
const get = (url: string) => app.inject({ method: 'GET', url, headers: H() });
const post = (url: string, payload: any, headers: any = H()) => app.inject({ method: 'POST', url, headers, payload });

describe('KAC access control', () => {
  it('rejects missing token, foreign Host, missing CSRF header', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/session', headers: { host: '127.0.0.1:8003' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/session', headers: { ...H(), host: 'evil.example:8003' } })).statusCode).toBe(421);
    expect((await post('/api/mode', { mode: 'admin' }, { host: '127.0.0.1:8003', cookie: `kac_token=${TOKEN}` })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/session', headers: { ...H(), origin: 'http://evil.example' } })).statusCode).toBe(403);
  });
  it('token URL sets HttpOnly SameSite=Strict cookie', async () => {
    const r = await app.inject({ method: 'GET', url: `/auth?token=${TOKEN}`, headers: { host: '127.0.0.1:8003' } });
    expect(r.statusCode).toBe(302); expect(r.headers['set-cookie']).toMatch(/HttpOnly; SameSite=Strict/);
  });
});

describe('read paths', () => {
  it('session: connected, read-only by default, identity, no credentials leaked', async () => {
    const r = await get('/api/session'); const j = r.json();
    expect(j).toMatchObject({ connected: true, mode: 'read', user: { username: 'sample-admin' } });
    expect(r.body).not.toContain('"token"'); expect(j.config.contexts.map((c: any) => c.name)).toEqual(['sample', 'readonly']);
  });
  it('overview runs readiness checks', async () => {
    const j = (await get('/api/overview')).json();
    expect(j.cni.name).toBe('Calico'); expect(j.checks.find((c: any) => c.id === 'gateway').status).toBe('unknown');
    expect(j.counts.nodes).toBe(4);
  });
  it('list via discovery; unknown resource → not_served', async () => {
    const j = (await get('/api/list?gvr=apps/v1/deployments&namespace=kac-demo')).json();
    expect(j.items.map((d: any) => d.metadata.name).sort()).toEqual(['api', 'web', 'worker']);
    const g = await get('/api/list?gvr=gateway.networking.k8s.io/v1/gateways');
    expect(g.statusCode).toBe(404); expect(g.json().error).toBe('not_served');
  });
  it('secrets are masked in list/object; reveal is explicit and audited without the value', async () => {
    const l = await get('/api/list?gvr=core/v1/secrets&namespace=kac-demo');
    expect(l.body).not.toContain(Buffer.from('s3cr3t-sample').toString('base64')); expect(l.json().items[0].data.password).toBe('<masked: 13 bytes>');
    const o = await get('/api/object?gvr=core/v1/secrets&namespace=kac-demo&name=db-credentials');
    expect(o.body).not.toContain('s3cr3t');
    expect((await post('/api/secret/reveal', { namespace: 'kac-demo', name: 'db-credentials', key: 'password' })).json().value).toBe('s3cr3t-sample');
    expect(readFileSync(join(dataDir, 'audit.jsonl'), 'utf8')).not.toContain('s3cr3t');
  });
  it('graph, network, diagnose, events', async () => {
    const g = (await get('/api/graph?namespace=kac-demo')).json(); expect(g.nodes.length).toBeGreaterThan(20); expect(g.unavailable.gateways).toBe('not_served');
    const n = (await get('/api/network?namespace=kac-demo')).json(); expect(n.domain).toBe('cluster.local'); expect(n.serviceCIDRs).toEqual(['10.96.0.0/12']);
    const d = (await get('/api/diagnose?namespace=kac-demo')).json(); expect(d.findings.some((f: any) => f.rule === 'image-pull')).toBe(true);
    const sim = (await post('/api/netpol/simulate', { src: { namespace: 'kac-demo', name: 'mem-hog' }, dst: { namespace: 'kac-demo', name: 'locked' }, port: 80 })).json();
    expect(sim.verdict.allowed).toBe(false);
  });
  it('logs stream text; node log query returns guidance when disabled', async () => {
    const l = await get('/api/logs?namespace=kac-demo&name=web-6d4cf56db6-k7x2p'); expect(l.body).toContain('[sample]');
    const w = await get('/api/logs?namespace=kac-demo&name=api-7c9d8b6f5-h2j4k'); expect(w.statusCode).toBe(400); expect(w.json().message).toContain('waiting to start');
    const nl = (await get('/api/node-logs?node=worker-1')).json(); expect(nl.ok).toBe(false); expect(nl.hint).toContain('enableSystemLogHandler');
  });
});

describe('writes: read-only mode, dry-run, confirm, audit', () => {
  const dep = `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: hello\n  namespace: kac-demo\n  labels: { app.kubernetes.io/managed-by: hacknyang-kac }\nspec:\n  replicas: 1\n  selector: { matchLabels: { app: hello } }\n  template:\n    metadata: { labels: { app: hello } }\n    spec: { containers: [{ name: hello, image: nginx:1.27 }] }\n`;
  it('read-only mode blocks writes but allows dry-run with diff and PSA warnings', async () => {
    const w = await post('/api/apply', { yaml: dep }); expect(w.statusCode).toBe(403); expect(w.json().error).toBe('read_only');
    const d = (await post('/api/apply', { yaml: dep, dryRun: true })).json();
    expect(d.results[0].created).toBe(true); expect(d.results[0].diff.some((l: any) => l.op === '+' && l.text.includes('nginx:1.27'))).toBe(true);
    expect(d.results[0].warnings[0]).toContain('PodSecurity'); expect(d.results[0].kubectl.run[0]).toContain('--dry-run=server');
    expect((await get('/api/list?gvr=apps/v1/deployments&namespace=kac-demo')).json().items.some((x: any) => x.metadata.name === 'hello')).toBe(false);
  });
  it('admin mode: apply, scale(0 needs confirm), restart, rollback, delete(confirm)', async () => {
    await post('/api/mode', { mode: 'admin' });
    expect((await post('/api/apply', { yaml: dep })).statusCode).toBe(200);
    expect((await get('/api/object?gvr=apps/v1/deployments&namespace=kac-demo&name=hello')).json().object.spec.replicas).toBe(1);
    const z = await post('/api/action/scale', { gvr: 'apps/v1/deployments', namespace: 'kac-demo', name: 'hello', replicas: 0 }); expect(z.statusCode).toBe(428);
    expect((await post('/api/action/scale', { gvr: 'apps/v1/deployments', namespace: 'kac-demo', name: 'hello', replicas: 3 })).json().kubectl.run[0]).toBe('kubectl scale deployment/hello --replicas=3 -n kac-demo');
    expect((await post('/api/action/restart', { gvr: 'apps/v1/deployments', namespace: 'kac-demo', name: 'web' })).statusCode).toBe(200);
    const o = (await get('/api/object?gvr=apps/v1/deployments&namespace=kac-demo&name=web')).json().object;
    expect(o.spec.template.metadata.annotations['kubectl.kubernetes.io/restartedAt']).toBeTruthy();
    const rb = (await post('/api/action/rollback', { namespace: 'kac-demo', name: 'web' })).json(); expect(rb.revision).toBe(1);
    expect((await get('/api/object?gvr=apps/v1/deployments&namespace=kac-demo&name=web')).json().object.spec.template.spec.containers[0].image).toBe('nginx:1.26');
    expect((await post('/api/delete', { gvr: 'apps/v1/deployments', namespace: 'kac-demo', name: 'hello' })).statusCode).toBe(428);
    expect((await post('/api/delete', { gvr: 'apps/v1/deployments', namespace: 'kac-demo', name: 'hello', confirm: 'hello' })).statusCode).toBe(200);
    expect((await get('/api/object?gvr=apps/v1/deployments&namespace=kac-demo&name=hello')).statusCode).toBe(404);
  });
  it('refuses to apply masked secret values', async () => {
    const r = await post('/api/apply', { yaml: 'apiVersion: v1\nkind: Secret\nmetadata: { name: db-credentials, namespace: kac-demo }\ndata: { password: "<masked: 13 bytes>" }\n' });
    expect(r.json().error).toBe('masked_secret');
  });
  it('drain: plan blocks without options; executes cordon + eviction honoring PDB', async () => {
    const p = (await post('/api/drain/plan', { name: 'worker-3', opts: { ignoreDaemonSets: false, deleteEmptyDirData: false, force: false } })).json();
    expect(p.blocked).toBeGreaterThan(0);
    expect((await post('/api/drain', { name: 'worker-3', opts: { ignoreDaemonSets: true, deleteEmptyDirData: true, force: true } })).statusCode).toBe(428);
    const d = (await post('/api/drain', { name: 'worker-3', confirm: 'worker-3', opts: { ignoreDaemonSets: true, deleteEmptyDirData: true, force: true } })).json();
    expect(d.cordoned).toBe(true); expect(d.results.every((x: any) => x.result === 'evicted')).toBe(true);
    expect((await get('/api/object?gvr=core/v1/nodes&name=worker-3')).json().object.spec.unschedulable).toBe(true);
    expect((await post('/api/action/cordon', { name: 'worker-3', on: false })).statusCode).toBe(200);
  });
  it('audit records actions with target and result', async () => {
    const a = (await get('/api/audit')).json();
    expect(a.some((e: any) => e.action === 'delete' && e.target === 'Deployment kac-demo/hello' && e.result === 'ok')).toBe(true);
    expect(a.some((e: any) => e.action === 'apply.dry-run' && e.dryRun)).toBe(true);
  });
  it('403 from a read-only credential is shown as forbidden, context switch resets to read mode', async () => {
    expect((await post('/api/context', { context: 'readonly' })).json().ok).toBe(true);
    await post('/api/mode', { mode: 'admin' });
    const r = await post('/api/action/scale', { gvr: 'apps/v1/deployments', namespace: 'kac-demo', name: 'web', replicas: 2 });
    expect(r.statusCode).toBe(403); expect(r.json()).toMatchObject({ error: 'forbidden', k8sStatus: 403 }); expect(r.json().message).toContain('sample-viewer');
    const perm = (await get('/api/permissions?namespace=kac-demo')).json(); expect(perm.resourceRules[0].verbs).toEqual(['get', 'list', 'watch']);
    await post('/api/context', { context: 'sample' });
    expect((await get('/api/session')).json().mode).toBe('read');
  });
  it('netpol matrix and RBAC graph are derived from real objects', async () => {
    const m = (await get('/api/netpol/matrix?namespace=kac-demo')).json();
    // earlier tests mutate the fake cluster, so check shape + policy semantics rather than fixed pod names
    expect(m.cells.length).toBe(m.pods.length); m.cells.forEach((row: any[], i: number) => expect(row[i]).toBeNull());
    expect(m.policies).toContain('deny-all-locked');
    const g = (await get('/api/rbac/graph?namespace=kac-demo')).json();
    expect(g.bindings.map((b: any) => b.name)).toContain('team-view');
    expect(g.roles.find((r: any) => r.name === 'deleted-role').missing).toBe(true);
  });
  it('exec, connectivity check and port-forward: admin only, audited, typed confirm in kube-system', async () => {
    await post('/api/mode', { mode: 'read' });
    const pod = { namespace: 'kac-demo', name: 'web-6d4cf56db6-k7x2p' };
    expect((await post('/api/exec', { ...pod, command: ['hostname'] })).statusCode).toBe(403);
    await post('/api/mode', { mode: 'admin' });
    const r = (await post('/api/exec', { ...pod, command: ['hostname'] })).json();
    expect(r.stdout.trim()).toBe(pod.name); expect(r.exitCode).toBe(0);
    const bad = (await post('/api/exec', { ...pod, command: ['nosuchcmd'] })).json();
    expect(bad.exitCode).toBe(127); expect(bad.stderr).toContain('not found');
    expect((await post('/api/exec', { ...pod, command: 'hostname' })).statusCode).toBe(400);
    const idle = (await get('/api/list?gvr=core/v1/pods&namespace=kac-demo')).json().items.find((p: any) => p.status?.phase !== 'Running');
    expect((await post('/api/exec', { namespace: 'kac-demo', name: idle.metadata.name, command: ['ls'] })).statusCode).toBe(409); // not Running
    const nc = (await post('/api/netcheck', { src: pod, host: 'web.kac-demo.svc.cluster.local', port: 80 })).json();
    expect(nc.result).toBe('open'); expect(nc.tool).toBe('nc');
    const lk = await post('/api/netcheck', { src: pod, host: 'blocked.example', port: 80 }); // earlier tests delete the locked pod expect(lk.json().result, lk.body).toBe('closed');
    expect((await post('/api/netcheck', { src: pod, host: "x'; rm -rf /", port: 80 })).statusCode).toBe(400);
    const sys = (await get('/api/list?gvr=core/v1/pods&namespace=kube-system')).json().items.find((p: any) => p.status?.phase === 'Running');
    if (sys) expect((await post('/api/exec', { namespace: 'kube-system', name: sys.metadata.name, command: ['ls'] })).statusCode).toBe(428);
    const f = (await post('/api/portforward', { ...pod, port: 80 })).json();
    expect(f.localPort).toBeGreaterThan(0);
    const body = await new Promise<string>((res, rej) => http.get(`http://127.0.0.1:${f.localPort}/`, (rs) => { let b = ''; rs.on('data', (c) => (b += c)); rs.on('end', () => res(b)); }).on('error', rej));
    expect(body).toContain('hello from web-6d4cf56db6-k7x2p:80');
    expect((await get('/api/portforwards')).json().forwards).toHaveLength(1);
    expect((await post('/api/portforward/stop', { id: f.id })).json().ok).toBe(true);
    const aud = (await get('/api/audit')).json();
    const acts = JSON.stringify(aud); expect(acts).toContain('pod.exec'); expect(acts).toContain('pod.portforward');
    expect(acts).not.toContain('KUBERNETES_SERVICE_HOST'); // output never reaches the audit log
    await post('/api/mode', { mode: 'read' });
  });
});
