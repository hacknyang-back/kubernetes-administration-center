import { useState } from 'react';
import { useApp, useFetch } from '../lib/state.tsx';
import { ErrorBox, Loading, Learn, Card } from '../components/ui.tsx';
import { RelationGraph } from '../components/Graph.tsx';
import { KINDS } from '../../../../packages/core/kinds.ts';

export function GraphPage({ q }: { q: URLSearchParams }) {
  const app = useApp();
  const ns = q.get('ns') ?? app.ns;
  const [focus, setFocus] = useState(q.get('focus') ?? '');
  const [depth, setDepth] = useState(2);
  const [kinds, setKinds] = useState<string>('');
  const { data, error, loading } = useFetch<any>(ns || focus ? `/graph?${ns ? `namespace=${encodeURIComponent(ns)}&` : ''}${focus ? `focus=${encodeURIComponent(focus)}&depth=${depth}` : ''}` : null, [focus, depth, ns]);
  const nodes = (data?.nodes ?? []).filter((n: any) => !kinds || kinds.split(',').includes(n.kind) || n.id === focus);
  const ids = new Set(nodes.map((n: any) => n.id));
  return (
    <div className="page">
      <div className="page-head"><div className="title"><h1>관계도 탐색</h1><p>ownerReferences·selector·EndpointSlice·볼륨 참조·nodeName·RBAC subject 등 <b>실제 API 필드</b>로 만든 관계도입니다. 노드를 누르면 상세로 이동하고, 마우스를 올리면 관계 이름이 보입니다.</p></div></div>
      {!ns && !focus && <div className="alert info"><div>대규모 클러스터 성능을 위해 관계도는 <b>네임스페이스를 선택</b>하거나 특정 리소스에서 시작해야 합니다. 상단에서 네임스페이스를 고르세요.</div></div>}
      <div className="row" style={{ marginBottom: 10 }}>
        <label className="f">시작 리소스 (Kind/ns/name)<input className="input mono" style={{ width: 360 }} value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="예: Deployment/kac-demo/web" /></label>
        <label className="f">깊이<select className="input" value={depth} onChange={(e) => setDepth(+e.target.value)}>{[1, 2, 3, 4, 5].map((d) => <option key={d}>{d}</option>)}</select></label>
        <label className="f">종류 필터<select className="input" value={kinds} onChange={(e) => setKinds(e.target.value)}>
          <option value="">전체</option><option value="Deployment,ReplicaSet,Pod,Node">워크로드 → 노드</option><option value="Service,EndpointSlice,Pod,Ingress,HTTPRoute,Gateway">Service 경로</option><option value="StatefulSet,Pod,PersistentVolumeClaim,PersistentVolume,StorageClass,Service">스토리지</option><option value="ServiceAccount,RoleBinding,ClusterRoleBinding,Role,ClusterRole,Pod">RBAC</option><option value="Pod,ConfigMap,Secret,PersistentVolumeClaim,ServiceAccount">Pod 참조</option>
        </select></label>
        {focus && <button className="btn" style={{ alignSelf: 'flex-end' }} onClick={() => setFocus('')}>시작점 해제</button>}
      </div>
      <ErrorBox error={error} what="관계도" />
      {loading && !data && <Loading />}
      {data && <Card><RelationGraph nodes={nodes} edges={data.edges.filter((e: any) => ids.has(e.from) && ids.has(e.to))} focus={focus} onOpen={(n) => { const kd = KINDS.find((k) => k.kind === n.kind); if (kd) location.hash = `#/o/${kd.group || 'core'}/${kd.version}/${kd.resource}/${n.namespace ?? '_'}/${n.name}`; }} />
        {Object.keys(data.unavailable ?? {}).length > 0 && <div className="small muted" style={{ marginTop: 6 }}>조회하지 못한 리소스(관계에서 제외): {Object.entries(data.unavailable).map(([k, v]) => `${k}(${v})`).join(', ')}</div>}</Card>}
      <div style={{ marginTop: 12 }}><Learn refs={['k8s-owners', 'k8s-labels']}>실선은 객체 필드에서 직접 읽은 관계(관찰값), 점선은 selector 매칭처럼 KAC가 계산한 관계(파생값)입니다. 빨간 점선 상자는 <b>참조되었지만 존재하지 않는</b> 객체입니다(예: 없는 ConfigMap, 없는 Service를 가리키는 Ingress).</Learn></div>
    </div>
  );
}
