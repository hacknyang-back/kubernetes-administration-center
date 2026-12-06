import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useApp, useFetch } from '../lib/state.tsx';
import { ErrorBox, Loading, Health, fmtTime, Learn, Empty } from '../components/ui.tsx';
import { KINDS } from '../../../../packages/core/kinds.ts';

export function Events() {
  const app = useApp();
  const [warnOnly, setWarnOnly] = useState(false); const [text, setText] = useState('');
  const { data, error, loading, refresh, live } = useFetch<any[]>(`/events${app.ns ? `?namespace=${encodeURIComponent(app.ns)}` : ''}`, [app.ns], { gvr: 'events.k8s.io/v1/events', namespace: app.ns || undefined });
  const list = (data ?? []).filter((e) => (!warnOnly || e.type === 'Warning') && (!text || `${e.reason} ${e.message} ${e.name}`.toLowerCase().includes(text.toLowerCase())));
  return (
    <div className="page">
      <div className="page-head">
        <div className="title"><h1>이벤트 타임라인</h1><p>events.k8s.io/v1 이벤트(없으면 core/v1)입니다. kube-apiserver 기본 <code>--event-ttl</code>은 1시간이라 오래된 이벤트는 사라집니다. KAC는 연결된 동안 본 이벤트를 메모리에 보관해 “KAC 보관”으로 표시합니다.</p></div>
        <div className="actions"><span className={`badge ${live ? 'h-ok' : 'outline'}`}>{live ? '실시간' : '정지'}</span><button className="btn" onClick={refresh}><RefreshCw />새로고침</button></div>
      </div>
      <div className="row" style={{ marginBottom: 10 }}><label className="check"><input type="checkbox" checked={warnOnly} onChange={(e) => setWarnOnly(e.target.checked)} />Warning만</label><input className="input" placeholder="검색 (reason, 메시지, 이름)" value={text} onChange={(e) => setText(e.target.value)} /></div>
      <ErrorBox error={error} what="이벤트" />
      {loading && !data && <Loading />}
      {data && !list.length && <div className="card"><Empty title="표시할 이벤트가 없습니다" /></div>}
      {list.length > 0 && <div className="card" style={{ overflow: 'auto' }}><table className="t"><thead><tr><th>마지막</th><th>유형</th><th>대상</th><th>reason</th><th>메시지</th><th>횟수</th><th>보고</th></tr></thead><tbody>
        {list.map((e) => { const kd = KINDS.find((k) => k.kind === e.kind); return (
          <tr key={e.uid}><td className="small nowrap">{fmtTime(e.last)}{e.retained && <div><span className="badge outline">KAC 보관</span></div>}</td><td><Health h={e.type === 'Warning' ? 'warn' : 'info'}>{e.type}</Health></td>
            <td className="mono small">{kd ? <a href={`#/o/${kd.group || 'core'}/${kd.version}/${kd.resource}/${e.namespace ?? '_'}/${e.name}`}>{e.kind}/{e.name}</a> : `${e.kind}/${e.name}`}{e.namespace && <div className="muted">{e.namespace}</div>}</td>
            <td className="mono small">{e.reason}</td><td className="small">{e.message}</td><td>{e.count}</td><td className="small muted">{e.source}</td></tr>); })}
      </tbody></table></div>}
      <div style={{ marginTop: 12 }}><Learn refs={['k8s-events']}>이벤트는 상태가 아니라 <b>기록</b>입니다. 같은 이벤트는 횟수(count/series)로 합쳐집니다. 진단 센터는 이벤트를 근거로 쓰되, 이벤트가 없으면 “근거 없음(만료 가능)”이라고 명시합니다.</Learn></div>
    </div>
  );
}
