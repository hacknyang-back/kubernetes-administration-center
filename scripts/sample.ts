// Run KAC against the SAMPLE fake API server (no real cluster). The UI shows a "샘플 데이터" banner.
// Usage: npm run sample            (FAKE_READONLY=1 npm run sample → read-only credential)
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startFake } from '../tests/fixtures/fake-kube.ts';

const root = resolve(import.meta.dirname, '..');
const data = resolve(process.env.KAC_DATA_DIR || join(root, 'data'));
mkdirSync(data, { recursive: true });
const fake = await startFake(+(process.env.FAKE_PORT || 0));
const kc = join(data, 'sample-kubeconfig');
writeFileSync(kc, `apiVersion: v1
kind: Config
clusters:
- name: sample
  cluster: { server: "http://127.0.0.1:${fake.port}", insecure-skip-tls-verify: true }  # plain-http local fake only
users:
- name: sample-user
  user: { token: "sample-token" }
contexts:
- name: sample-cp1-w3
  context: { cluster: sample, user: sample-user, namespace: kac-demo }
current-context: sample-cp1-w3
`, { mode: 0o600 });
console.log(`  [sample] fake API server: http://127.0.0.1:${fake.port}`);
const child = spawn(process.execPath, [join(root, 'apps/server/main.ts')], { stdio: 'inherit', env: { ...process.env, KAC_SAMPLE: '1', KAC_KUBECONFIG: kc, KUBECONFIG: '' } });
const stop = () => { child.kill(); fake.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
child.on('exit', (code) => { fake.close(); process.exit(code ?? 0); });
