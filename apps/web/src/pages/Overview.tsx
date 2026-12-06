import { RefreshCw, BookOpen } from 'lucide-react';
import { useFetch, useApp } from '../lib/state.tsx';
import { Card, ErrorBox, Loading, Health, Src, Learn, Refs } from '../components/ui.tsx';
import { CubeMascot } from '../components/Cube.tsx';

const ST = { ok: 'ok', warn: 'warn', err: 'err', unknown: 'unknown' } as const;
const GUIDE: Record<string, string> = {
  nodes: 'NotReady 노드: kubelet·컨테이너 런타임 상태, 노드 네트워크, 인증서 만료를 확인합니다.',
  cni: 'CNI 미설치 시 노드가 NotReady(NetworkReady=false)로 남습니다. 클러스터에 맞는 CNI를 설치하세요.',
  dns: 'CoreDNS가 없으면 Service 이름 해석이 실패합니다. kubeadm은 기본으로 CoreDNS를 설치합니다.',
  metrics: 'kubectl top, HPA(CPU/메모리)에는 Metrics API 구현체(예: metrics-server)가 필요합니다.',
  storage: '동적 프로비저닝에는 StorageClass와 그 프로비저너(CSI 드라이버 등)가 필요합니다. 기본 StorageClass는 하나만 두세요.',
  ingress: 'Ingress는 컨트롤러가 처리합니다. Ingress NGINX는 2026-03 은퇴했으므로 다른 컨트롤러나 Gateway API를 검토하세요.',
  gateway: 'Gateway API는 CRD로 별도 설치하며, GatewayClass를 제공하는 구현체가 필요합니다.',
  skew: 'kubelet은 kube-apiserver보다 최대 3개 마이너 버전까지 낮을 수 있고, 더 높으면 안 됩니다.',
  'kube-proxy': 'kube-proxy가 없으면 CNI가 Service 처리(kube-proxy 대체)를 하는지 확인하세요. ipvs 모드는 v1.35 폐기, v1.40 제거 예정입니다.',
};

export function Overview() {
  const { session } = useApp();
  const { data: o, error, loading, refresh } = useFetch<any>('/overview');
  return (
    <div className="page">
      <div className="page-head">
        <div className="title"><h1>클러스터 개요</h1><p>API Discovery와 실제 객체로 감지한 구성 요소·준비 상태입니다. 노드 수·역할·버전·CNI 등은 가정하지 않고 감지합니다.</p></div>
        <div className="actions"><a className="btn" href="#/topology">토폴로지로 보기</a><a className="btn" href="#/learn">Cube 배움터</a><button className="btn" onClick={refresh}><RefreshCw />새로고침</button></div>
      </div>
      <ErrorBox error={error} what="개요 조회" />
      {loading && !o && <Loading />}
      {o && (
        <div className="stack">
          <div className="grid g4">
            <Card><div className="stat" style={{ padding: 0 }}><div className="l">Kubernetes (API Server)</div><div className="v mono">{o.serverVersion ?? '—'}</div><div className="small muted">{session?.config.current}</div></div></Card>
            <Card><div className="stat" style={{ padding: 0 }}><div className="l">노드</div><div className="v">{o.counts.nodes ?? '권한 없음'}</div><div className="small muted">Control Plane {o.nodes.filter((n: any) => n.controlPlane).length} · 그 외 {o.nodes.filter((n: any) => !n.controlPlane).length}</div></div></Card>
            <Card><div className="stat" style={{ padding: 0 }}><div className="l">네트워크</div><div className="v" style={{ fontSize: 17 }}>{o.cni.name ?? 'CNI 미확인'} <Src s="derived" title={o.cni.evidence} /></div><div className="small muted">kube-proxy: {o.kubeProxy.present ? o.kubeProxy.mode ?? '모드 미확인' : '없음'} · 도메인 {o.clusterDomain.domain ?? '미확인'}</div></div></Card>
            <Card><div className="stat" style={{ padding: 0 }}><div className="l">API</div><div className="v">{o.counts.apiGroups}<span className="small muted"> 그룹</span></div><div className="small muted">리소스 {o.counts.resources}개 · 네임스페이스 {o.counts.namespaces ?? '—'}</div></div></Card>
          </div>

          <ReadinessSummary checks={o.checks} />

          <div className="grid g2">
            <Card title="준비 상태 점검 (읽기 전용)" actions={<span className="small muted">점검은 아무것도 변경하지 않습니다</span>}>
              <table className="t"><tbody>
                {o.checks.map((c: any) => (
                  <tr key={c.id}>
                    <td style={{ width: 92 }}><Health h={ST[c.status as keyof typeof ST]} /></td>
                    <td><div style={{ fontWeight: 600 }}>{c.title} <Src s={c.source} /></div><div className="small">{c.detail}</div>{c.evidence && <div className="small muted mono">근거: {c.evidence}</div>}
                      {c.status !== 'ok' && GUIDE[c.id] && <div className="small learn-only" style={{ color: 'var(--accent-text)', marginTop: 2 }}>→ {GUIDE[c.id]}</div>}
                      {c.doc && <div className="learn-only"><Refs ids={[c.doc]} /></div>}
                    </td>
                  </tr>
                ))}
              </tbody></table>
            </Card>
            <div className="stack">
              <Card title="Control Plane">
                <table className="t"><thead><tr><th>구성 요소</th><th>상태</th><th>근거</th></tr></thead><tbody>
                  {o.controlPlane.map((c: any) => (
                    <tr key={c.component}><td className="mono">{c.component}</td>
                      <td>{!c.observable ? <Health h="unknown">관찰 불가</Health> : c.pod ? <Health h={c.ready ? 'ok' : 'err'}>{c.ready ? 'Ready' : 'NotReady'}</Health> : <Health h="info">Lease만</Health>}</td>
                      <td className="small">{c.pod ? <>static Pod <span className="mono">{c.pod}</span> @ {c.node}</> : ''}{c.leaseHolder ? <div>리더 Lease: <span className="mono">{c.leaseHolder}</span></div> : null}</td></tr>
                  ))}
                </tbody></table>
                {o.readyz.length > 0 && <div className="chips" style={{ marginTop: 8 }}>{o.readyz.map((r: any) => <span key={r.name} className="chip" style={{ color: r.ok ? 'var(--ok)' : 'var(--err)' }}>{r.ok ? '✓' : '✗'} {r.name}</span>)}</div>}
                <Learn refs={['k8s-components', 'k8s-health']}>componentstatuses API는 폐기되어 사용하지 않습니다. KAC는 <b>/readyz?verbose</b>, kubeadm static Pod, 리더 선출 <b>Lease</b>로 Control Plane을 확인합니다. 관리형 클러스터처럼 보이지 않으면 “관찰 불가”로 표시합니다.</Learn>
              </Card>
              <Card title="노드">
                <table className="t"><thead><tr><th>이름</th><th>역할</th><th>상태</th><th>kubelet</th><th>할당 가능</th></tr></thead><tbody>
                  {o.nodes.map((n: any) => (
                    <tr key={n.name} className="click" onClick={() => (location.hash = `#/o/core/v1/nodes/_/${n.name}`)}>
                      <td className="mono">{n.name}</td><td>{n.roles.length ? n.roles.join(', ') : <span className="muted">(역할 라벨 없음)</span>}</td>
                      <td><Health h={!n.ready ? 'err' : n.pressure.length || n.unschedulable ? 'warn' : 'ok'}>{n.ready ? (n.unschedulable ? 'Ready·cordon' : 'Ready') : 'NotReady'}</Health>{n.pressure.map((p: string) => <span key={p} className="badge h-warn" style={{ marginLeft: 4 }}>{p}</span>)}</td>
                      <td className="mono small">{n.kubelet}{n.skew !== 'ok' && n.skew !== 'unknown' && <span className="badge h-warn">skew</span>}</td>
                      <td className="small">CPU {n.cpu} · {(n.memory / 2 ** 30).toFixed(1)}Gi</td>
                    </tr>
                  ))}
                </tbody></table>
              </Card>
            </div>
          </div>

          <Card title={<h3 className="row"><BookOpen size={16} />클러스터 구축 가이드 (읽기 전용 안내)</h3>}>
            <p className="small">KAC는 클러스터를 자동으로 구축하지 않습니다. 대표 구성(Control Plane 1 + Worker 3)을 kubeadm으로 만들 때의 순서와 KAC가 점검하는 항목입니다.</p>
            <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
              <li>모든 노드: 컨테이너 런타임(containerd 등), kubelet·kubeadm 설치, swap·커널 모듈·sysctl 준비</li>
              <li>Control Plane: <code>kubeadm init</code> → kubeconfig 준비 → <b>CNI 설치</b> (설치 전 노드는 NotReady가 정상)</li>
              <li>Worker 3대: <code>kubeadm join</code> → 위 “노드 Ready” 점검으로 확인</li>
              <li>애드온: Metrics API 구현체, StorageClass(+CSI/프로비저너), 필요 시 Ingress 컨트롤러 또는 Gateway API 구현체</li>
              <li>KAC 연결: 관리용 kubeconfig를 이 VM에 별도 경로로 복사 → <code>KAC_KUBECONFIG=… npm start</code></li>
            </ol>
            <div style={{ marginTop: 6 }}><Refs ids={['k8s-kubeadm-create', 'k8s-network-plugins', 'k8s-skew']} /></div>
          </Card>
        </div>
      )}
    </div>
  );
}

function ReadinessSummary({ checks }: { checks: any[] }) {
  const bad = checks.filter((c) => c.status === 'err'), warn = checks.filter((c) => c.status === 'warn');
  const mood = bad.length ? 'alert' : warn.length ? 'calm' : 'happy';
  return (
    <div className="card"><div className="card-b row" style={{ gap: 16 }}>
      <CubeMascot size={64} mood={mood} />
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 700 }}>{bad.length ? `오류 ${bad.length}건을 먼저 확인하세요` : warn.length ? `주의 ${warn.length}건 — 클러스터는 동작 중입니다` : '감지한 모든 점검 항목이 정상입니다'}</div>
        <div className="small muted">{[...bad, ...warn].map((c) => c.title).join(' · ') || '정상 항목도 “추정/미확인” 표시를 함께 확인하세요.'}</div>
      </div>
      <a className="btn" href="#/diagnose">진단 센터 열기</a>
    </div></div>
  );
}
