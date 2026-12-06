// pods/exec (one-shot, no TTY) and pods/portforward over the Kubernetes WebSocket channel protocol.
// https://kubernetes.io/docs/reference/kubectl/generated/kubectl_exec/  ·  …/kubectl_port-forward/
import net from 'node:net';
import { Writable, PassThrough } from 'node:stream';
import { Exec, PortForward } from '@kubernetes/client-node';
import { kubeConfig } from './kube.ts';

export type ExecResult = { stdout: string; stderr: string; exitCode: number | null; status: string; message?: string; truncated: boolean; ms: number };
const CAP = 64 * 1024;

/** Run a command in a container and collect its output (capped, with a timeout). */
export async function execOnce(ns: string, pod: string, container: string, command: string[], timeoutMs = 15000): Promise<ExecResult> {
  const kc = kubeConfig(); if (!kc) throw new Error('클러스터에 연결되어 있지 않습니다');
  const t0 = Date.now(); let out = '', err = '', truncated = false;
  const sink = (add: (s: string) => void) => new Writable({ write(c, _e, cb) { add(c.toString('utf8')); cb(); } });
  const take = (s: string, cur: string) => { if (cur.length + s.length > CAP) { truncated = true; return cur + s.slice(0, Math.max(0, CAP - cur.length)); } return cur + s; };
  return new Promise<ExecResult>((resolve, reject) => {
    let done = false; let ws: any;
    const finish = (r: Omit<ExecResult, 'stdout' | 'stderr' | 'truncated' | 'ms'>) => { if (done) return; done = true; clearTimeout(timer); try { ws?.close(); } catch {} resolve({ ...r, stdout: out, stderr: err, truncated, ms: Date.now() - t0 }); };
    const timer = setTimeout(() => finish({ exitCode: null, status: 'Timeout', message: `${timeoutMs / 1000}초 안에 끝나지 않아 연결을 닫았습니다` }), timeoutMs);
    new Exec(kc).exec(ns, pod, container, command, sink((s) => (out = take(s, out))), sink((s) => (err = take(s, err))), null, false, (st: any) => {
      // the status channel carries a metav1.Status: Success, or Failure with reason NonZeroExitCode + causes[ExitCode]
      const code = st?.status === 'Success' ? 0 : Number(st?.details?.causes?.find((c: any) => c.reason === 'ExitCode')?.message ?? NaN);
      finish({ exitCode: Number.isNaN(code) ? null : code, status: st?.status ?? 'Unknown', message: st?.message });
    }).then((w) => { ws = w; w.on('close', () => setTimeout(() => finish({ exitCode: null, status: 'Closed', message: '상태 응답 없이 연결이 닫혔습니다' }), 50)); },
      (e: any) => { if (!done) { done = true; clearTimeout(timer); reject(Object.assign(new Error(wsError(e)), { status: e?.statusCode ?? 502 })); } });
  });
}
const wsError = (e: any) => String(e?.message ?? e).replace(/^Unexpected server response: 403.*/, 'pods/exec 권한이 없습니다 (403)').slice(0, 300);

/** TCP/HTTP reachability from inside a pod, using whatever tool its image has. Never installs anything. */
export function probeScript(host: string, port: number) {
  if (!/^[a-zA-Z0-9.\-:]+$/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('host 또는 port 형식이 잘못되었습니다');
  // try nc → bash /dev/tcp → wget → curl; print one marker line the server parses
  return ['sh', '-c', [
    `H='${host}'; P=${port}`,
    `if command -v nc >/dev/null 2>&1; then nc -z -w 3 "$H" "$P" >/dev/null 2>&1 && echo KAC_PROBE=open:nc || echo KAC_PROBE=closed:nc; exit 0; fi`,
    `if command -v bash >/dev/null 2>&1; then timeout 3 bash -c "</dev/tcp/$H/$P" >/dev/null 2>&1 && echo KAC_PROBE=open:bash || echo KAC_PROBE=closed:bash; exit 0; fi`,
    `if command -v wget >/dev/null 2>&1; then wget -T 3 -q -O /dev/null "http://$H:$P/" >/dev/null 2>&1; r=$?; [ $r -eq 0 ] || [ $r -eq 8 ] && echo KAC_PROBE=open:wget || echo KAC_PROBE=closed:wget; exit 0; fi`,
    `if command -v curl >/dev/null 2>&1; then curl -s -o /dev/null -m 3 "http://$H:$P/"; r=$?; [ $r -eq 0 ] || [ $r -eq 52 ] && echo KAC_PROBE=open:curl || echo KAC_PROBE=closed:curl; exit 0; fi`,
    `echo KAC_PROBE=notool`,
  ].join('\n')];
}
export function parseProbe(r: ExecResult) {
  const m = /KAC_PROBE=(open|closed|notool)(?::(\w+))?/.exec(r.stdout);
  if (!m) return { result: 'exec-failed' as const, tool: null, detail: (r.stderr || r.message || r.status).slice(0, 300) };
  return { result: m[1] === 'notool' ? ('no-tool' as const) : (m[1] as 'open' | 'closed'), tool: m[2] ?? null, detail: m[1] === 'notool' ? '컨테이너 이미지에 nc/bash/wget/curl이 없어 검사할 수 없습니다 (distroless 등)' : '' };
}

// ── port-forward: a 127.0.0.1 listener; every TCP connection opens its own WebSocket stream (like kubectl)
export type Forward = { id: string; namespace: string; pod: string; port: number; localPort: number; started: string; connections: number };
const forwards = new Map<string, { f: Forward; server: net.Server }>();
export const listForwards = () => [...forwards.values()].map((x) => x.f);
export async function startForward(namespace: string, pod: string, port: number): Promise<Forward> {
  const kc = kubeConfig(); if (!kc) throw new Error('클러스터에 연결되어 있지 않습니다');
  if (forwards.size >= 10) throw new Error('동시에 열 수 있는 port-forward는 10개까지입니다');
  const pf = new PortForward(kc);
  const id = `${namespace}/${pod}:${port}`;
  if (forwards.has(id)) return forwards.get(id)!.f;
  const server = net.createServer((sock) => {
    const f = forwards.get(id)?.f; if (f) f.connections++;
    const input = new PassThrough(); sock.pipe(input);
    pf.portForward(namespace, pod, [port], sock, null, input).then((ws: any) => {
      ws.on?.('close', () => sock.end()); sock.on('close', () => { try { ws.close?.(); } catch {} });
    }, () => sock.destroy());
    sock.on('error', () => {});
  });
  await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', () => res()); });
  const f: Forward = { id, namespace, pod, port, localPort: (server.address() as net.AddressInfo).port, started: new Date().toISOString(), connections: 0 };
  forwards.set(id, { f, server });
  return f;
}
export function stopForward(id: string) { const x = forwards.get(id); if (!x) return false; x.server.close(); forwards.delete(id); return true; }
export function stopAllForwards() { for (const id of [...forwards.keys()]) stopForward(id); }
