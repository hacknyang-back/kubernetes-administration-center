// Node / Pod / Service network — three layers, each value tagged observed/derived/unknown.
// Service VIPs live in a separate dashed "virtual" layer: they are rules, not interfaces.
import { useMemo, useState } from 'react';
import { ArrowRight, Server, Boxes, Share2, Play } from 'lucide-react';
import { useApp, useFetch } from '../lib/state.tsx';
import { post } from '../lib/api.ts';
import { Card, ErrorBox, Loading, Health, Src, SourceLegend, Learn, Empty, Cmd } from '../components/ui.tsx';
import { selectorString } from '../../../../packages/core/selector.ts';

const V = ({ v }: { v: { value: any; source: string; from: string } }) => (
  <span>{Array.isArray(v.value) ? (v.value.length ? v.value.join(', ') : '—') : String(v.value)} <Src s={v.source as any} title={v.from} /></span>
);

export function NetworkPage({ q }: { q: URLSearchParams }) {
  const app = useApp();
  const { data, error, loading } = useFetch<any>(`/network${app.ns ? `?namespace=${encodeURIComponent(app.ns)}` : ''}`, [app.ns]);
  const [svcKey, setSvcKey] = useState<string | null>(q.get('svc'));
  const [podKey, setPodKey] = useState<string | null>(null);
  const svc = data?.services.find((s: any) => `${s.namespace}/${s.name}` === svcKey);
  const hlPods = new Set<string>(svc ? svc.endpoints.filter((e: any) => e.pod).map((e: any) => `${svc.namespace}/${e.pod}`) : []);
  const pod = data?.pods.find((p: any) => `${p.namespace}/${p.name}` === podKey);

  return (
    <div className="page">
      <div className="page-head">
        <div className="title"><h1>네트워크 3계층</h1><p>Node Network · Pod Network · Service Network를 분리해 실제 객체로 보여 줍니다. Service를 선택하면 EndpointSlice가 가리키는 Pod가 노드 위에서 강조됩니다.</p></div>
        <div className="actions"><a className="btn" href="#/topology">토폴로지 · 트래픽 따라가기 →</a><SourceLegend /></div>
      </div>
      <ErrorBox error={error} what="네트워크 조회" />
      {loading && !data && <Loading />}
      {data && (
        <div className="stack">
          <div className="row small">
            <span className="chip">cluster domain: {data.domain ?? '미확인'}</span><Src s={data.domain ? 'derived' : 'unknown'} title={data.domainEvidence} />
            <span className="chip">Service CIDR: {data.serviceCIDRs?.join(', ') ?? '미확인'}</span><Src s={data.serviceCIDRs ? 'observed' : 'unknown'} title="networking.k8s.io/v1 ServiceCIDR" />
            {data.cni && <span className="chip">CNI: {data.cni.name ?? '미확인'} (추정)</span>}
          </div>

          <section className="layer" aria-label="Node Network와 Pod Network">
            <div className="lh"><Server size={18} /><h2>Node Network</h2><span className="small muted">노드 주소(InternalIP/ExternalIP/Hostname)</span><span className="grow" /><Boxes size={18} /><h2>Pod Network</h2><span className="small muted">노드별 Pod IP — 점선 테두리 = hostNetwork(노드 IP 공유)</span></div>
            <div className="nodecols">
              {data.nodes.map((n: any) => (
                <div key={n.name} className="ncol">
                  <div className="nh"><Health h={n.ready ? 'ok' : 'err'}>{n.ready ? 'Ready' : 'NotReady'}</Health><a className="mono" href={`#/o/core/v1/nodes/_/${n.name}`}>{n.name}</a></div>
                  <div className="small muted">{n.roles.join(', ') || '역할 라벨 없음'}</div>
                  <div className="kv small" style={{ marginTop: 6 }}>
                    <dt>InternalIP</dt><dd className="mono"><V v={n.internalIP} /></dd>
                    {n.externalIP.value.length > 0 && <><dt>ExternalIP</dt><dd className="mono"><V v={n.externalIP} /></dd></>}
                    <dt>podCIDRs</dt><dd className="mono"><V v={n.podCIDRs} /></dd>
                    <dt>관찰 대역</dt><dd className="mono"><V v={n.observedPodRanges} /></dd>
                  </div>
                  <div style={{ marginTop: 6 }}>
                    {data.pods.filter((p: any) => p.node === n.name).sort((a: any, b: any) => Number(a.hostNetwork) - Number(b.hostNetwork) || a.name.localeCompare(b.name)).map((p: any) => (
                      <div key={p.namespace + p.name} className={`pod ${p.hostNetwork ? 'host' : ''} ${hlPods.has(`${p.namespace}/${p.name}`) || podKey === `${p.namespace}/${p.name}` ? 'hl' : ''}`} onClick={() => setPodKey(`${p.namespace}/${p.name}`)} title={`${p.namespace}/${p.name} · ${p.status}${p.policies.value.length ? ` · NetworkPolicy: ${p.policies.value.join(', ')}` : ''}`}>
                        <Health h={p.health}>{''}</Health><span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                        {p.policies.value.length > 0 && <span className="badge outline" title="NetworkPolicy가 선택함">NP</span>}
                        <span className="ip">{p.hostNetwork ? 'host' : p.ips.value[0] ?? '—'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {data.pods.some((p: any) => !p.node) && <div className="ncol"><div className="nh">미배치 Pod</div><div className="small muted">아직 노드가 정해지지 않음 (Pending)</div>{data.pods.filter((p: any) => !p.node).map((p: any) => <div key={p.name} className="pod" onClick={() => setPodKey(`${p.namespace}/${p.name}`)}><Health h={p.health}>{''}</Health><span className="mono">{p.name}</span><span className="ip">IP 없음</span></div>)}</div>}
            </div>
            <Learn refs={['k8s-networking', 'k8s-network-plugins', 'k8s-dual-stack']}>모든 Pod는 고유 IP를 받고 NAT 없이 다른 노드의 Pod와 통신할 수 있어야 합니다(Kubernetes 네트워크 모델). 이를 구현하는 것은 <b>CNI 플러그인</b>입니다. <code>node.spec.podCIDRs</code>는 IPAM 방식에 따라 비어 있거나 실제 할당과 다를 수 있어, KAC는 실제 Pod IP 분포(파생값)를 함께 보여 줍니다.</Learn>
          </section>

          {pod && <PodNetPanel pod={pod} data={data} onClose={() => setPodKey(null)} />}

          <section className="layer virtual" aria-label="Service Network">
            <div className="lh"><Share2 size={18} /><h2>Service Network (가상)</h2><span className="small muted">ClusterIP는 NIC에 붙은 주소가 아니라 kube-proxy 또는 CNI가 만든 규칙으로만 존재합니다</span></div>
            <div className="grid g4">
              {data.services.map((s: any) => (
                <div key={s.namespace + s.name} className={`svc ${svcKey === `${s.namespace}/${s.name}` ? 'on' : ''}`} onClick={() => setSvcKey(`${s.namespace}/${s.name}`)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSvcKey(`${s.namespace}/${s.name}`)}>
                  <div className="row" style={{ justifyContent: 'space-between' }}><b className="mono">{s.name}</b><span className="badge outline">{s.type}</span></div>
                  <div className="small muted mono">{s.namespace} · {s.clusterIPs.value.join(', ') || (s.externalName ?? '—')}</div>
                  <div className="small">{s.specType === 'ExternalName' ? 'DNS CNAME' : <Health h={!s.selector ? 'idle' : s.readyCount.value > 0 ? 'ok' : 'err'}>{s.selector ? `엔드포인트 ${s.readyCount.value}/${s.endpoints.length} ready` : 'selector 없음'}</Health>}</div>
                </div>
              ))}
            </div>
            {!data.services.length && <Empty title="Service가 없습니다" />}
          </section>
          {svc && <Card title={`Service ${svc.namespace}/${svc.name}`} actions={<a className="btn sm" href={`#/o/core/v1/services/${svc.namespace}/${svc.name}`}>상세</a>}><ServiceBody s={svc} path={data.paths[`${svc.namespace}/${svc.name}`]} /></Card>}
        </div>
      )}
      <NetpolMatrix ns={app.ns || 'default'} />
    </div>
  );
}

function ServiceBody({ s, path }: { s: any; path: any[] }) {
  return (
    <div className="stack">
      <div className="kv">
        <dt>타입</dt><dd>{s.type}{s.type === 'Headless' && ' (clusterIP: None — VIP 없이 DNS가 Pod IP를 직접 반환)'}</dd>
        <dt>ClusterIP</dt><dd className="mono"><V v={s.clusterIPs} /> {s.ipFamilies.length > 0 && <span className="small muted">{s.ipFamilies.join('/')} · {s.ipFamilyPolicy}</span>}</dd>
        <dt>포트</dt><dd className="mono">{s.ports.map((p: any) => `${p.name ? p.name + ' ' : ''}${p.port}→${p.targetPort}${p.nodePort ? ` (NodePort ${p.nodePort})` : ''}/${p.protocol}`).join(', ') || '—'}</dd>
        <dt>selector</dt><dd className="mono">{s.selector ? selectorString(s.selector) : '없음 — EndpointSlice를 직접 관리하는 Service'}</dd>
        <dt>DNS</dt><dd className="mono"><V v={s.dns} /></dd>
        {s.podDns && <><dt>Pod DNS</dt><dd className="mono"><V v={s.podDns} /></dd></>}
        {s.loadBalancer && <><dt>LoadBalancer</dt><dd><V v={s.loadBalancer} /></dd></>}
        {s.externalName && <><dt>ExternalName</dt><dd className="mono">{s.externalName}</dd></>}
      </div>
      <div><div className="small muted" style={{ marginBottom: 4 }}>EndpointSlice → Pod <Src s="observed" /> ({s.slices.join(', ') || '슬라이스 없음'})</div>
        {s.endpoints.length ? <table className="t"><thead><tr><th>주소</th><th>Pod</th><th>노드</th><th>조건</th><th>포트</th></tr></thead><tbody>
          {s.endpoints.map((e: any, i: number) => <tr key={i}><td className="mono">{e.addresses.join(', ')}</td><td className="mono">{e.pod ? <a href={`#/o/core/v1/pods/${s.namespace}/${e.pod}`}>{e.pod}</a> : '—'}</td><td className="mono">{e.node ?? '—'}</td>
            <td><Health h={e.ready ? 'ok' : e.terminating ? 'info' : 'warn'}>{e.ready ? 'ready' : 'not ready'}</Health>{!e.serving && <span className="badge h-warn">not serving</span>}{e.terminating && <span className="badge h-info">terminating</span>}</td><td className="mono small">{e.ports.join(', ')}</td></tr>)}
        </tbody></table> : <div className="small">엔드포인트 없음 {s.selector && '— 진단 센터에서 원인(selector 불일치/Ready 아님)을 확인하세요.'}</div>}</div>
      <div>
        <div className="small muted" style={{ marginBottom: 4 }}>접근 경로 <Src s="concept" /></div>
        <div className="path">{path.map((st, i) => <span key={i} className="row" style={{ gap: 0 }}>{i > 0 && <span className="ar"><ArrowRight size={16} /></span>}<span className="st"><b>{st.label}</b><div className="small mono">{st.detail}</div></span></span>)}</div>
        <div className="small muted" style={{ marginTop: 4 }}>개념 도식입니다 — 실제 패킷 경로를 관찰한 것이 아니며, 구현은 kube-proxy 모드(iptables/nftables/ipvs) 또는 CNI(kube-proxy 대체)에 따라 다릅니다.</div>
      </div>
      <Learn refs={['k8s-service', 'k8s-endpointslices', 'k8s-kube-proxy', 'k8s-dns']}>Service는 selector로 Pod를 고르고, EndpointSlice 컨트롤러가 그 Pod 중 주소를 모아 <b>EndpointSlice</b>를 만듭니다. Ready가 아닌 Pod는 ready=false로 표시되어 트래픽에서 빠집니다. v1 Endpoints는 v1.33부터 폐기(deprecated)되었습니다.</Learn>
    </div>
  );
}

/** Service detail summary (reuses the network model). */
export function ServiceNet({ o }: { o: any }) {
  const { data, error } = useFetch<any>(`/network?namespace=${encodeURIComponent(o.metadata.namespace)}`, [o.metadata.resourceVersion]);
  const s = data?.services.find((x: any) => x.name === o.metadata.name);
  return <><ErrorBox error={error} />{!data ? <Loading /> : s ? <><ServiceBody s={s} path={data.paths[`${s.namespace}/${s.name}`]} /><a className="btn sm" style={{ marginTop: 8 }} href={`#/topology?svc=${encodeURIComponent(`${s.namespace}/${s.name}`)}`}>토폴로지에서 이 Service로 가는 트래픽 따라가기 →</a></> : null}</>;
}

function PodNetPanel({ pod, data, onClose }: { pod: any; data: any; onClose: () => void }) {
  const others = data.pods.filter((p: any) => p !== pod && p.ips.value.length);
  const [dst, setDst] = useState(''); const [port, setPort] = useState('80'); const [res, setRes] = useState<any>(null); const [err, setErr] = useState<any>(null);
  return (
    <Card title={`Pod ${pod.namespace}/${pod.name}`} actions={<><a className="btn sm" href={`#/o/core/v1/pods/${pod.namespace}/${pod.name}`}>상세</a><button className="btn sm" onClick={onClose}>닫기</button></>}>
      <div className="kv">
        <dt>IP</dt><dd className="mono"><V v={pod.ips} />{pod.hostNetwork && <span className="badge h-info" style={{ marginLeft: 6 }}>hostNetwork — 노드의 네트워크 네임스페이스·IP를 그대로 사용</span>}</dd>
        <dt>노드</dt><dd className="mono">{pod.node ?? '미배치'}</dd>
        <dt>NetworkPolicy</dt><dd><V v={pod.policies} /> {pod.ingressIsolated && <span className="badge h-warn">ingress 격리</span>} {pod.egressIsolated && <span className="badge h-warn">egress 격리</span>}</dd>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <span className="small">정책 시뮬레이션: 이 Pod →</span>
        <select className="input" value={dst} onChange={(e) => setDst(e.target.value)} aria-label="대상 Pod"><option value="">대상 Pod 선택</option>{others.map((p: any) => <option key={p.namespace + p.name} value={`${p.namespace}/${p.name}`}>{p.namespace}/{p.name}</option>)}</select>
        <input className="input" style={{ width: 80 }} value={port} onChange={(e) => setPort(e.target.value)} aria-label="포트" />
        <button className="btn" disabled={!dst} onClick={async () => { setErr(null); try { const [ns, name] = dst.split('/'); setRes(await post('/netpol/simulate', { src: { namespace: pod.namespace, name: pod.name }, dst: { namespace: ns, name }, port: +port })); } catch (e) { setErr(e); } }}><Play />평가</button>
      </div>
      <ErrorBox error={err} />
      {res && <Verdict r={res} />}
    </Card>
  );
}

function Verdict({ r }: { r: any }) {
  const v = r.verdict;
  return (
    <div className={`alert ${v.allowed ? 'ok' : 'warn'}`} style={{ marginTop: 8 }}>
      <div>
        <div className="ttl">정책 기준 {v.allowed ? '허용' : '차단'} <Src s="derived" title="NetworkPolicy 스펙을 KAC가 평가한 결과" /></div>
        <div className="small">수신(ingress): {v.ingress.isolated ? (v.ingress.allowedBy.length ? `허용 — ${v.ingress.allowedBy.join(', ')}` : '격리됨, 허용 규칙 없음') : '격리 안 됨(모두 허용)'} · 송신(egress): {v.egress.isolated ? (v.egress.allowedBy.length ? `허용 — ${v.egress.allowedBy.join(', ')}` : '격리됨, 허용 규칙 없음') : '격리 안 됨'}</div>
        <div className="small muted">{r.enforcement?.policy === 'yes' ? `CNI(${r.enforcement.name})가 정책을 적용하는 것으로 추정됩니다.` : r.enforcement?.policy === 'no' ? `CNI(${r.enforcement.name})는 NetworkPolicy를 적용하지 않아 실제로는 통과할 수 있습니다.` : '정책이 작성되었지만 실제 적용 여부는 미확인입니다 (CNI 지원 여부에 따름).'}</div>
      </div>
    </div>
  );
}

export function PolicySummary({ o }: { o: any }) {
  const pods = useFetch<any>(`/list?gvr=core/v1/pods&namespace=${encodeURIComponent(o.metadata.namespace)}`);
  const { data: net } = useFetch<any>(`/network?namespace=${encodeURIComponent(o.metadata.namespace)}`);
  const selected = useMemo(() => (net?.pods ?? []).filter((p: any) => p.policies.value.includes(o.metadata.name)), [net, o]);
  const types = o.spec?.policyTypes?.length ? o.spec.policyTypes : ['Ingress', ...(o.spec?.egress ? ['Egress'] : [])];
  const peer = (p: any) => p.ipBlock ? `ipBlock ${p.ipBlock.cidr}${p.ipBlock.except ? ` except ${p.ipBlock.except.join(',')}` : ''}` : `${p.namespaceSelector ? `ns(${selectorString(p.namespaceSelector) || '모두'})` : '같은 ns'}${p.podSelector ? ` · pod(${selectorString(p.podSelector) || '모두'})` : ''}`;
  const ports = (ps?: any[]) => (ps?.length ? ps.map((p) => `${p.port ?? '모든'}${p.endPort ? '-' + p.endPort : ''}/${p.protocol ?? 'TCP'}`).join(', ') : '모든 포트');
  return (
    <div className="stack">
      <div className="kv"><dt>podSelector</dt><dd className="mono">{selectorString(o.spec?.podSelector) || '{} — 네임스페이스의 모든 Pod'}</dd><dt>방향</dt><dd>{types.join(', ')}</dd>
        <dt>선택된 Pod</dt><dd>{pods.error ? '조회 실패' : selected.length ? <div className="chips">{selected.map((p: any) => <a key={p.name} className="chip" href={`#/o/core/v1/pods/${p.namespace}/${p.name}`}>{p.name}</a>)}</div> : <span className="muted">없음</span>} <Src s="derived" /></dd></div>
      {types.includes('Ingress') && <div><b className="small">수신 허용 규칙</b>{(o.spec?.ingress ?? []).length ? <ul className="small">{o.spec.ingress.map((r: any, i: number) => <li key={i}>출발지: {r.from?.length ? r.from.map(peer).join(' 또는 ') : '모두'} · 포트: {ports(r.ports)}</li>)}</ul> : <div className="small" style={{ color: 'var(--warn)' }}>규칙 없음 → 선택된 Pod로 들어오는 트래픽 모두 차단</div>}</div>}
      {types.includes('Egress') && <div><b className="small">송신 허용 규칙</b>{(o.spec?.egress ?? []).length ? <ul className="small">{o.spec.egress.map((r: any, i: number) => <li key={i}>목적지: {r.to?.length ? r.to.map(peer).join(' 또는 ') : '모두'} · 포트: {ports(r.ports)}</li>)}</ul> : <div className="small" style={{ color: 'var(--warn)' }}>규칙 없음 → 나가는 트래픽 모두 차단 (DNS 53 포함)</div>}</div>}
      <Learn refs={['k8s-netpol']}>정책은 <b>허용 목록</b>입니다. 어떤 정책이 Pod를 선택하면 그 방향은 정책들의 허용 규칙 합집합만 통과합니다. 실제 차단은 CNI가 정책을 지원해야 일어납니다. 네트워크 3계층 화면에서 Pod를 선택해 트래픽을 시뮬레이션할 수 있습니다.</Learn>
      <Cmd cmd={`kubectl describe networkpolicy ${o.metadata.name} -n ${o.metadata.namespace}`} />
    </div>
  );
}

/** Namespace-wide "who can reach whom" from the same evaluator as the NetworkPolicy lab. */
function NetpolMatrix({ ns }: { ns: string }) {
  const { data, error } = useFetch<any>(`/netpol/matrix?namespace=${encodeURIComponent(ns)}`, [ns]);
  return (
    <div style={{ marginTop: 12 }}><Card title={<div className="row"><h3>정책 연결 행렬 — {ns}</h3><Src s="derived" title="NetworkPolicy 스펙 의미로 계산 (포트·프로토콜 무관: 어떤 포트든 하나라도 허용 규칙이 있으면 허용으로 표시)" /></div>} actions={<a className="btn sm" href="#/learn/netpol">배움터: NetworkPolicy 실험실 →</a>}>
      <ErrorBox error={error} what="정책 행렬" />
      {data && (data.pods.length < 2 ? <Empty title="Pod가 2개 이상 있어야 행렬을 그립니다" /> : <>
        <div className="small muted" style={{ marginBottom: 6 }}>행 = 보내는 Pod, 열 = 받는 Pod. 이 네임스페이스의 정책 {data.policies.length}개{data.policies.length ? `: ${data.policies.join(', ')}` : ' — 정책이 없으면 모두 허용'}.{data.truncated && ' (처음 30개 Pod만 표시)'}</div>
        <div style={{ overflowX: 'auto' }}><table className="t compact np-matrix"><thead><tr><th>보내는 쪽 ＼ 받는 쪽</th>{data.pods.map((p: string) => <th key={p} className="mono small">{p}</th>)}</tr></thead><tbody>
          {data.pods.map((p: string, i: number) => <tr key={p}><th className="mono small">{p}</th>{data.cells[i].map((c: boolean | null, j: number) => <td key={j} className={c === null ? 'self' : c ? 'ok' : 'err'} title={c === null ? '자기 자신' : `${p} → ${data.pods[j]}: ${c ? '허용' : '차단'}`}>{c === null ? '·' : c ? '허용' : '차단'}</td>)}</tr>)}
        </tbody></table></div>
        <div className="small muted" style={{ marginTop: 6 }}>{data.enforcement?.name ? `CNI 감지: ${data.enforcement.name}${data.enforcement.policy === 'no' ? ' — 이 CNI는 NetworkPolicy를 적용하지 않습니다 (표의 차단은 실제로 일어나지 않음)' : data.enforcement.policy === 'unknown' ? ' — NetworkPolicy 지원 여부 불명' : ''}` : 'CNI를 감지하지 못했습니다 — 실제 차단 여부는 CNI 지원에 달려 있습니다.'}</div>
      </>)}
    </Card></div>
  );
}
