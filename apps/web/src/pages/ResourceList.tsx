import { useState } from 'react';
import { Plus, Search, Radio } from 'lucide-react';
import { useApp, useFetch } from '../lib/state.tsx';
import { COLUMNS } from '../lib/columns.tsx';
import { ErrorBox, Loading, Empty, age, Learn } from '../components/ui.tsx';
import { KINDS } from '../../../../packages/core/kinds.ts';

const SIBLINGS: Record<string, string[]> = {
  'rbac.authorization.k8s.io/v1/rolebindings': ['rbac.authorization.k8s.io/v1/clusterrolebindings', 'rbac.authorization.k8s.io/v1/roles', 'rbac.authorization.k8s.io/v1/clusterroles'],
  'core/v1/resourcequotas': ['core/v1/limitranges', 'scheduling.k8s.io/v1/priorityclasses', 'policy/v1/poddisruptionbudgets', 'autoscaling/v2/horizontalpodautoscalers'],
  'gateway.networking.k8s.io/v1/gateways': ['gateway.networking.k8s.io/v1/gatewayclasses', 'gateway.networking.k8s.io/v1/httproutes'],
  'networking.k8s.io/v1/ingresses': ['networking.k8s.io/v1/ingressclasses'],
  'storage.k8s.io/v1/storageclasses': ['storage.k8s.io/v1/csidrivers', 'storage.k8s.io/v1/volumeattachments'],
  'core/v1/nodes': ['coordination.k8s.io/v1/leases'],
};
const famOf = (g: string) => Object.entries(SIBLINGS).find(([k, v]) => k === g || v.includes(g));

export function ResourceList({ gvr, q }: { gvr: string; q: URLSearchParams }) {
  const app = useApp();
  const [g, v, res] = gvr.split('/');
  const kd = KINDS.find((k) => (k.group || 'core') === g && k.resource === res);
  const [filter, setFilter] = useState('');
  const [sel, setSel] = useState(q.get('l') ?? '');
  const ns = kd?.namespaced === false ? '' : app.ns;
  const path = `/list?gvr=${encodeURIComponent(gvr)}${ns ? `&namespace=${encodeURIComponent(ns)}` : ''}${sel ? `&labelSelector=${encodeURIComponent(sel)}` : ''}`;
  const { data, error, loading, live } = useFetch<any>(path, [], { gvr, namespace: ns || undefined });
  const fam = famOf(gvr);
  const items = (data?.items ?? []).filter((o: any) => !filter || o.metadata.name.includes(filter)).sort((a: any, b: any) => (a.metadata.namespace ?? '').localeCompare(b.metadata.namespace ?? '') || a.metadata.name.localeCompare(b.metadata.name));
  const cols = COLUMNS[kd?.kind ?? data?.resource?.kind] ?? [];
  const kind = kd?.kind ?? data?.resource?.kind ?? res;
  const namespaced = data?.resource?.namespaced ?? kd?.namespaced ?? true;

  return (
    <div className="page">
      <div className="page-head">
        <div className="title"><h1>{kind} <span className="small muted mono">{gvr.replace(/^core\//, '')}</span></h1>{kd && <p>{kd.ko} — {kd.concept}</p>}</div>
        <div className="actions">
          <span className={`badge ${live ? 'h-ok' : 'outline'}`} title="watch(resourceVersion) 기반 실시간 갱신"><Radio />{live ? '실시간' : '정지'}</span>
          <a className="btn primary" href={`#/apply?kind=${kind}&gvr=${encodeURIComponent(gvr)}`}><Plus />YAML로 만들기</a>
        </div>
      </div>
      {fam && <div className="tabs">{[fam[0], ...fam[1]].map((x) => <button key={x} className={x === gvr ? 'on' : ''} onClick={() => (location.hash = '#/r/' + x)}>{KINDS.find((k) => `${k.group || 'core'}/${k.version}/${k.resource}` === x)?.kind ?? x}</button>)}</div>}
      <div className="row" style={{ marginBottom: 10 }}>
        <div className="row" style={{ gap: 4 }}><Search size={15} className="muted" /><input className="input" placeholder="이름 검색" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="이름 검색" /></div>
        <input className="input mono" style={{ width: 260 }} placeholder="라벨 셀렉터 (예: app=web,tier!=db)" defaultValue={sel} onKeyDown={(e) => e.key === 'Enter' && setSel((e.target as HTMLInputElement).value)} aria-label="라벨 셀렉터" />
        <span className="small muted">{namespaced ? (ns ? `네임스페이스 ${ns}` : '모든 네임스페이스') : '클러스터 범위 리소스'} · {items.length}개</span>
      </div>
      {error?.code === 'not_served' ? (
        <div className="card"><Empty title={`${kind}: 이 클러스터에 설치되어 있지 않음`}>{error.message}</Empty>
          {kd && <div className="card-b"><Learn refs={kd.refs}>{kd.concept}</Learn></div>}</div>
      ) : <ErrorBox error={error} what={`${kind} 목록`} />}
      {loading && !data && <Loading />}
      {data && !items.length && <div className="card"><Empty title={`${kind}이(가) 없습니다`}>{ns ? `네임스페이스 ${ns}` : '전체'}{sel ? ` · 셀렉터 ${sel}` : ''}</Empty></div>}
      {items.length > 0 && (
        <div className="card" style={{ overflow: 'auto' }}>
          <table className="t"><thead><tr><th>이름</th>{namespaced && !ns && <th>네임스페이스</th>}{cols.map((c) => <th key={c.h}>{c.h}</th>)}<th>생성</th></tr></thead>
            <tbody>{items.map((o: any) => (
              <tr key={o.metadata.uid ?? o.metadata.name} className="click" onClick={() => (location.hash = `#/o/${gvr}/${o.metadata.namespace ?? '_'}/${o.metadata.name}`)}>
                <td className="mono" style={{ fontWeight: 600 }}><a href={`#/o/${gvr}/${o.metadata.namespace ?? '_'}/${o.metadata.name}`} onClick={(e) => e.stopPropagation()}>{o.metadata.name}</a></td>
                {namespaced && !ns && <td className="mono small">{o.metadata.namespace}</td>}
                {cols.map((c) => <td key={c.h} className={c.mono ? 'mono small' : ''}>{c.f(o)}</td>)}
                <td className="small muted nowrap">{age(o.metadata.creationTimestamp)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
