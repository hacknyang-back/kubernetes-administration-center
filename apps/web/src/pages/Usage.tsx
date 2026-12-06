import { useApp, useFetch } from '../lib/state.tsx';
import { ErrorBox, Loading, Learn, Empty, Cmd, Card } from '../components/ui.tsx';
import { parseQuantity } from '../../../../packages/core/podstatus.ts';

export function Usage() {
  const app = useApp();
  const { data, error, loading } = useFetch<any>(`/metrics${app.ns ? `?namespace=${encodeURIComponent(app.ns)}` : ''}`, [app.ns]);
  const nodes = useFetch<any>('/list?gvr=core/v1/nodes');
  const alloc = Object.fromEntries((nodes.data?.items ?? []).map((n: any) => [n.metadata.name, n.status?.allocatable]));
  const bar = (v: number, max: number) => <div style={{ background: 'var(--surface-3)', borderRadius: 4, height: 8, width: 140 }}><div style={{ width: `${Math.min(100, (v / max) * 100)}%`, height: 8, borderRadius: 4, background: v / max > 0.9 ? 'var(--err)' : v / max > 0.7 ? 'var(--warn)' : 'var(--ok)' }} /></div>;
  return (
    <div className="page">
      <div className="page-head"><div className="title"><h1>리소스 사용량</h1><p>Metrics API(metrics.k8s.io — v1 우선, 없으면 v1beta1)의 현재 사용량입니다. 이력이 아니라 최근 측정값입니다.</p></div></div>
      <ErrorBox error={error} />
      {loading && !data && <Loading />}
      {data && !data.available && <div className="card"><Empty title="Metrics API를 사용할 수 없습니다" mood="alert">{data.reason}</Empty><div className="card-b"><Learn refs={['k8s-metrics', 'k8s-hpa']}>Metrics API는 Kubernetes에 기본 포함된 구현이 아니라 <b>metrics-server</b> 같은 구현체를 설치해야 제공됩니다. 없으면 <code>kubectl top</code>과 CPU/메모리 기반 HPA가 동작하지 않습니다. 설치는 클러스터 범위 변경이므로 KAC는 자동 설치하지 않습니다.</Learn><div style={{ marginTop: 8 }}><Cmd cmd="kubectl get apiservices | grep metrics" /></div></div></div>}
      {data?.available && (
        <div className="stack">
          <div className="small muted">metrics.k8s.io/{data.version}</div>
          <Card title="노드"><table className="t"><thead><tr><th>노드</th><th>CPU</th><th /><th>메모리</th><th /></tr></thead><tbody>
            {data.nodes.map((n: any) => { const c = parseQuantity(n.usage.cpu), m = parseQuantity(n.usage.memory), a = alloc[n.metadata.name]; return <tr key={n.metadata.name}><td className="mono">{n.metadata.name}</td><td className="mono">{c.toFixed(2)} / {a?.cpu ?? '?'}</td><td>{a && bar(c, parseQuantity(a.cpu))}</td><td className="mono">{(m / 2 ** 20).toFixed(0)}Mi / {a?.memory ?? '?'}</td><td>{a && bar(m, parseQuantity(a.memory))}</td></tr>; })}
          </tbody></table></Card>
          <Card title="Pod"><table className="t"><thead><tr><th>Pod</th><th>컨테이너</th><th>CPU</th><th>메모리</th></tr></thead><tbody>
            {data.pods.flatMap((p: any) => p.containers.map((c: any) => <tr key={p.metadata.namespace + p.metadata.name + c.name}><td className="mono small">{p.metadata.namespace}/{p.metadata.name}</td><td className="mono small">{c.name}</td><td className="mono">{(parseQuantity(c.usage.cpu) * 1000).toFixed(0)}m</td><td className="mono">{(parseQuantity(c.usage.memory) / 2 ** 20).toFixed(0)}Mi</td></tr>))}
          </tbody></table></Card>
        </div>
      )}
    </div>
  );
}
