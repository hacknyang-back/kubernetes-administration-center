// Pod status interpretation from conditions + container states, not just phase.
// Mirrors the STATUS column logic of `kubectl get pods` (printPod in kubectl/pkg/printers).
// https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/
// Sidecars (init containers with restartPolicy: Always): https://kubernetes.io/docs/concepts/workloads/pods/sidecar-containers/

export type Health = 'ok' | 'warn' | 'err' | 'info' | 'idle';

export type ContainerView = {
  name: string; type: 'init' | 'sidecar' | 'app' | 'ephemeral'; image: string;
  state: string; reason?: string; message?: string; exitCode?: number;
  ready: boolean; started?: boolean; restartCount: number;
  lastState?: { reason?: string; exitCode?: number; finishedAt?: string; message?: string };
};

export type PodView = {
  status: string; health: Health; ready: string; restarts: number; containers: ContainerView[];
  conditions: { type: string; status: string; reason?: string; message?: string; lastTransitionTime?: string }[];
};

function stateOf(cs: any) {
  if (!cs?.state) return { state: 'Unknown' };
  if (cs.state.running) return { state: 'Running' };
  if (cs.state.waiting) return { state: 'Waiting', reason: cs.state.waiting.reason, message: cs.state.waiting.message };
  if (cs.state.terminated) return { state: 'Terminated', reason: cs.state.terminated.reason, message: cs.state.terminated.message, exitCode: cs.state.terminated.exitCode };
  return { state: 'Unknown' };
}

export function podView(pod: any): PodView {
  const spec = pod.spec ?? {}; const st = pod.status ?? {};
  const statusMap = (list: any[] = []) => new Map(list.map((c) => [c.name, c]));
  const initS = statusMap(st.initContainerStatuses), appS = statusMap(st.containerStatuses), ephS = statusMap(st.ephemeralContainerStatuses);
  const mk = (c: any, type: ContainerView['type'], s: any): ContainerView => {
    const term = s?.lastState?.terminated;
    return {
      name: c.name, type, image: c.image, ...stateOf(s), ready: !!s?.ready, started: s?.started, restartCount: s?.restartCount ?? 0,
      lastState: term ? { reason: term.reason, exitCode: term.exitCode, finishedAt: term.finishedAt, message: term.message } : undefined,
    };
  };
  const containers: ContainerView[] = [
    ...(spec.initContainers ?? []).map((c: any) => mk(c, c.restartPolicy === 'Always' ? 'sidecar' : 'init', initS.get(c.name))),
    ...(spec.containers ?? []).map((c: any) => mk(c, 'app', appS.get(c.name))),
    ...(spec.ephemeralContainers ?? []).map((c: any) => mk(c, 'ephemeral', ephS.get(c.name))),
  ];
  const apps = containers.filter((c) => c.type === 'app');
  const restarts = containers.filter((c) => c.type !== 'ephemeral').reduce((n, c) => n + c.restartCount, 0);
  const readyN = apps.filter((c) => c.ready).length;

  // kubectl printPod order: phase/reason → init container failures → app container waiting/terminated → deletion.
  let status: string = st.reason || st.phase || 'Unknown';
  let initializing = false;
  const inits = containers.filter((c) => c.type === 'init' || c.type === 'sidecar');
  for (let i = 0; i < inits.length; i++) {
    const c = inits[i];
    if (c.state === 'Terminated' && c.exitCode === 0) continue;
    if (c.type === 'sidecar' && c.started) continue;
    if (c.state === 'Terminated') status = c.reason ? `Init:${c.reason}` : `Init:ExitCode:${c.exitCode}`;
    else if (c.state === 'Waiting' && c.reason && c.reason !== 'PodInitializing') status = `Init:${c.reason}`;
    else status = `Init:${i}/${inits.length}`;
    initializing = true; break;
  }
  if (!initializing) {
    let hasRunning = false;
    for (const c of [...apps].reverse()) {
      if (c.state === 'Waiting' && c.reason) status = c.reason;
      else if (c.state === 'Terminated' && c.reason) status = c.reason;
      else if (c.state === 'Terminated') status = `ExitCode:${c.exitCode}`;
      else if (c.state === 'Running' && c.ready) hasRunning = true;
    }
    if (status === 'Completed' && hasRunning) status = 'Running';
  }
  if (pod.metadata?.deletionTimestamp) status = st.reason === 'NodeLost' ? 'Unknown' : 'Terminating';

  const conditions = (st.conditions ?? []).map((c: any) => ({ type: c.type, status: c.status, reason: c.reason, message: c.message, lastTransitionTime: c.lastTransitionTime }));
  return { status, health: healthOf(status, readyN, apps.length, st.phase), ready: `${readyN}/${apps.length}`, restarts, containers, conditions };
}

const ERR = /BackOff|Err|Error|OOMKilled|Invalid|Failed|ContainerCannotRun|DeadlineExceeded|Evicted|Unknown|ExitCode:[1-9]/;
export function healthOf(status: string, ready: number, total: number, phase?: string): Health {
  if (ERR.test(status)) return 'err';
  if (status === 'Completed' || phase === 'Succeeded') return 'idle';
  if (status === 'Running' && ready === total) return 'ok';
  if (status === 'Terminating') return 'info';
  return 'warn';
}

/** Resource quantity → number (cores for cpu, bytes for memory). */
export function parseQuantity(q: string | number | undefined | null): number {
  if (q === undefined || q === null || q === '') return 0;
  if (typeof q === 'number') return q;
  const m = /^([+-]?[\d.]+(?:e[+-]?\d+)?)([a-zA-Z]*)$/.exec(q.trim());
  if (!m) return NaN;
  const n = parseFloat(m[1]);
  const mult: Record<string, number> = { '': 1, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, Pi: 1024 ** 5, Ei: 1024 ** 6 };
  return m[2] in mult ? n * mult[m[2]] : NaN;
}

export function ownerOf(obj: any): { kind: string; name: string; uid: string } | null {
  const o = (obj?.metadata?.ownerReferences ?? []).find((r: any) => r.controller) ?? obj?.metadata?.ownerReferences?.[0];
  return o ? { kind: o.kind, name: o.name, uid: o.uid } : null;
}

export function isMirrorPod(pod: any) { return !!pod?.metadata?.annotations?.['kubernetes.io/config.mirror']; }
