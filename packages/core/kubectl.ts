// Equivalent kubectl commands for every KAC action + a command to verify the result.
const n = (ns?: string | null) => (ns ? ` -n ${ns}` : '');
const kindArg = (kind: string) => kind.toLowerCase();

export type Cmd = { run: string[]; verify: string[] };

export function kubectlFor(action: string, a: { kind: string; name: string; namespace?: string | null; replicas?: number; revision?: number; opts?: any; container?: string }): Cmd {
  const r = `${kindArg(a.kind)}/${a.name}`, N = n(a.namespace);
  switch (action) {
    case 'scale': return { run: [`kubectl scale ${r} --replicas=${a.replicas}${N}`], verify: [`kubectl get ${r}${N}`, `kubectl rollout status ${r}${N}`] };
    case 'restart': return { run: [`kubectl rollout restart ${r}${N}`], verify: [`kubectl rollout status ${r}${N}`, `kubectl get rs${N} -o wide`] };
    case 'rollback': return { run: [`kubectl rollout undo ${r}${a.revision ? ` --to-revision=${a.revision}` : ''}${N}`], verify: [`kubectl rollout status ${r}${N}`, `kubectl rollout history ${r}${N}`] };
    case 'delete': return { run: [`kubectl delete ${r}${N}`], verify: [`kubectl get ${r}${N}  # NotFound 이면 삭제 완료`] };
    case 'apply': return { run: [`kubectl apply --server-side --field-manager=hacknyang-kac -f <파일>`], verify: [`kubectl get ${r}${N} -o yaml`] };
    case 'dry-run': return { run: [`kubectl apply --server-side --field-manager=hacknyang-kac --dry-run=server -f <파일>`, `kubectl diff --server-side -f <파일>`], verify: [] };
    case 'cordon': return { run: [`kubectl cordon ${a.name}`], verify: [`kubectl get node ${a.name}  # STATUS에 SchedulingDisabled`] };
    case 'uncordon': return { run: [`kubectl uncordon ${a.name}`], verify: [`kubectl get node ${a.name}`] };
    case 'drain': return { run: [`kubectl drain ${a.name}${a.opts?.ignoreDaemonSets ? ' --ignore-daemonsets' : ''}${a.opts?.deleteEmptyDirData ? ' --delete-emptydir-data' : ''}${a.opts?.force ? ' --force' : ''}`], verify: [`kubectl get pods -A --field-selector spec.nodeName=${a.name}`] };
    case 'logs': return { run: [`kubectl logs ${a.name}${N}${a.container ? ` -c ${a.container}` : ''}${a.opts?.previous ? ' --previous' : ''}${a.opts?.follow ? ' -f' : ''}`], verify: [] };
    case 'node-logs': return { run: [`kubectl get --raw "/api/v1/nodes/${a.name}/proxy/logs/?query=${a.opts?.query ?? 'kubelet'}"`], verify: [] };
    case 'label': return { run: [`kubectl label ${r}${N} ${a.opts?.set ?? '<key>=<value>'} --overwrite`], verify: [`kubectl get ${r}${N} --show-labels`] };
    case 'taint': return { run: [`kubectl taint node ${a.name} ${a.opts?.set ?? '<key>=<value>:<effect>'}`], verify: [`kubectl describe node ${a.name} | grep Taints`] };
    default: return { run: [`kubectl get ${r}${N} -o yaml`, `kubectl describe ${r}${N}`], verify: [] };
  }
}
