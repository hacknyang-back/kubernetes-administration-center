import { lessonForRule } from '../../../../packages/core/lessons.ts';
import { School } from 'lucide-react';
import { RefreshCw, ExternalLink } from 'lucide-react';
import { useApp, useFetch } from '../lib/state.tsx';
import { Card, ErrorBox, Loading, Health, Cmd, Refs, Empty, Learn, fmtTime } from '../components/ui.tsx';
import { CubeMascot } from '../components/Cube.tsx';
import { KINDS } from '../../../../packages/core/kinds.ts';

const EV = { event: '이벤트', condition: '조건', field: '필드', derived: 'KAC 계산' } as const;
const link = (r: any) => { const k = KINDS.find((x) => x.kind === r.kind); return k ? `#/o/${k.group || 'core'}/${k.version}/${k.resource}/${r.namespace ?? '_'}/${r.name}` : null; };

export function FindingCard({ f }: { f: any }) {
  const href = link(f.resource);
  const lesson = lessonForRule(f.rule, `${f.summary} ${f.evidence.map((e: any) => e.text ?? e.message ?? "").join(" ")}`);
  return (
    <div className={`card finding ${f.severity}`}><div className="card-b stack" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div className="row"><Health h={f.severity}>{{ err: '오류', warn: '주의', info: '정보' }[f.severity as 'err']}</Health>
          <span className={`badge ${f.certainty === 'confirmed' ? 'brand' : 'outline'}`} title={f.certainty === 'confirmed' ? '근거가 원인을 직접 말함' : '근거로 추정한 가능한 원인'}>{f.certainty === 'confirmed' ? '확정 원인' : '가능한 원인'}</span>
          <b>{f.title}</b></div>
        {href ? <a className="mono small row" href={href}>{f.resource.kind}/{f.resource.namespace ? f.resource.namespace + '/' : ''}{f.resource.name}<ExternalLink size={12} /></a> : <span className="mono small">{f.resource.kind}/{f.resource.name}</span>}
      </div>
      <div>{f.summary}</div>
      <div><div className="small muted">근거</div>{f.evidence.length ? f.evidence.map((e: any, i: number) => <div key={i} className="ev"><span className="tg"><span className={`src ${e.type === 'derived' ? 'derived' : ''}`}>{EV[e.type as keyof typeof EV]}</span></span><span className="mono small" style={{ flex: 1 }}>{e.text}</span>{e.at && <span className="small muted nowrap">{fmtTime(e.at)}</span>}</div>) : <div className="small muted">근거 없음</div>}</div>
      {f.next.length > 0 && <div className="stack" style={{ gap: 4 }}><div className="small muted">다음 확인</div>{f.next.map((c: string) => <Cmd key={c} cmd={c} />)}</div>}
      {lesson && <a className="small learn-link" href={`#/learn/${lesson.id}`}><School size={13} /> 배움터에서 같은 상황 재현해 보기: {lesson.title}</a>}
      <div className="learn-only"><Refs ids={f.refs} /></div>
    </div></div>
  );
}

export function Diagnose() {
  const app = useApp();
  const { data, error, loading, refresh } = useFetch<any>(`/diagnose${app.ns ? `?namespace=${encodeURIComponent(app.ns)}` : ''}`, [app.ns]);
  const f = data?.findings ?? [];
  const n = (s: string) => f.filter((x: any) => x.severity === s).length;
  return (
    <div className="page">
      <div className="page-head">
        <div className="title"><h1>진단 센터</h1><p>공식 문서(Debug Pods · Debug Services · Debug Running Pods · Troubleshooting Clusters)의 절차를 규칙으로 옮겨, 관찰된 조건·이벤트·필드만 근거로 원인을 제시합니다. 근거가 원인을 직접 말할 때만 “확정 원인”으로 표시합니다.</p></div>
        <div className="actions"><button className="btn" onClick={refresh}><RefreshCw />다시 진단</button></div>
      </div>
      <ErrorBox error={error} what="진단" />
      {loading && !data && <Loading text="진단 규칙 실행 중…" />}
      {data && (
        <div className="stack">
          <div className="card"><div className="card-b row" style={{ gap: 16 }}>
            <CubeMascot size={72} mood={n('err') ? 'alert' : f.length ? 'calm' : 'happy'} />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 16 }}>{n('err') ? `오류 ${n('err')}건 · 주의 ${n('warn')}건 · 정보 ${n('info')}건` : f.length ? `주의 ${n('warn')}건 · 정보 ${n('info')}건` : '발견된 문제가 없습니다'}</div>
              <div className="small muted">범위: {app.ns || '모든 네임스페이스'} · 이벤트 {data.eventCount}건 확인{data.retainedEvents ? ` (그중 ${data.retainedEvents}건은 API 서버에서 만료되어 KAC가 보관한 것)` : ''} · 이벤트 기본 보존 1시간(--event-ttl)이라 오래된 근거는 없을 수 있습니다.</div>
              {Object.keys(data.unavailable ?? {}).length > 0 && <div className="small muted">조회하지 못해 규칙에서 제외: {Object.entries(data.unavailable).map(([k, v]) => `${k}(${v})`).join(', ')}</div>}
            </div>
          </div></div>
          {f.map((x: any, i: number) => <FindingCard key={i} f={x} />)}
          {!f.length && <Card><Empty title="진단 규칙에 걸린 항목이 없습니다" mood="happy">문제가 있는데 보이지 않으면 범위(네임스페이스)와 권한을 확인하세요.</Empty></Card>}
          <Learn refs={['k8s-debug-pods', 'k8s-debug-service', 'k8s-debug-running-pod', 'k8s-debug-cluster']}>진단 규칙: Pod Pending(스케줄러 메시지 해석), ImagePullBackOff, CrashLoopBackOff(exit code 의미), OOMKilled, CreateContainerConfigError, Readiness 실패로 엔드포인트 제외, selector 불일치, 롤아웃 정체, replicas 미충족, PVC Pending(WaitForFirstConsumer는 정상), Node NotReady·압박 조건, NetworkPolicy 전면 차단, 노드에 들어갈 수 없는 requests.</Learn>
        </div>
      )}
    </div>
  );
}
