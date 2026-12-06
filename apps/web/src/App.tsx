import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';
import { Menu, X, LayoutDashboard, Stethoscope, Activity, Server, FolderTree, Boxes, Layers, Copy, Cpu, Timer, Clock, Network, Share2, Globe, Shield, Waypoints, Database, HardDrive, Archive, FileCog, KeyRound, UserCog, Lock, ScrollText, FileCode2, History, Settings as SettingsIcon, Moon, Sun, ShieldAlert, ShieldCheck, GraduationCap, Wrench, Gauge, School, Map as MapIcon } from 'lucide-react';
import { AppProvider, useApp } from './lib/state.tsx';
import { post } from './lib/api.ts';
import { KacLogo, CubeMascot } from './components/Cube.tsx';
import { Toasts, Modal, Cmd, Loading } from './components/ui.tsx';
import { Overview } from './pages/Overview.tsx';
import { ResourceList } from './pages/ResourceList.tsx';
import { ResourceDetail } from './pages/ResourceDetail.tsx';
import { Diagnose } from './pages/Diagnose.tsx';
import { Events } from './pages/Events.tsx';
import { Access } from './pages/Access.tsx';
import { Audit } from './pages/Audit.tsx';
import { SettingsPage } from './pages/Settings.tsx';
import { Usage } from './pages/Usage.tsx';
// heavier pages (simulator, SVG overlays, YAML parser) load on demand
const named = <K extends string>(f: () => Promise<Record<K, any>>, k: K) => lazy<ComponentType<any>>(() => f().then((m) => ({ default: m[k] })));
const Learn = named(() => import('./pages/Learn.tsx'), 'Learn');
const Topology = named(() => import('./pages/Topology.tsx'), 'Topology');
const NetworkPage = named(() => import('./pages/Network.tsx'), 'NetworkPage');
const GraphPage = named(() => import('./pages/GraphPage.tsx'), 'GraphPage');
const Apply = named(() => import('./pages/Apply.tsx'), 'Apply');

export type Route = { path: string[]; q: URLSearchParams };
export const go = (h: string) => { location.hash = h; };
function useRoute(): Route {
  const parse = () => { const [p, q] = location.hash.replace(/^#\/?/, '').split('?'); return { path: p ? p.split('/').map(decodeURIComponent) : [], q: new URLSearchParams(q ?? '') }; };
  const [r, setR] = useState(parse);
  useEffect(() => { const f = () => setR(parse()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return r;
}

type NavItem = [string, string, ComponentType<any>] | [string, string, ComponentType<any>, string];
const NAV: [string, NavItem[]][] = [
  ['학습', [['learn', 'Cube 배움터', School], ['topology', '클러스터 토폴로지', MapIcon]]],
  ['개요', [['overview', '클러스터 개요', LayoutDashboard], ['diagnose', '진단 센터', Stethoscope], ['events', '이벤트 타임라인', Activity], ['usage', '리소스 사용량', Gauge]]],
  ['클러스터', [['r/core/v1/nodes', '노드', Server], ['r/core/v1/namespaces', '네임스페이스', FolderTree]]],
  ['워크로드', [['r/apps/v1/deployments', 'Deployment', Layers], ['r/apps/v1/statefulsets', 'StatefulSet', Database], ['r/apps/v1/daemonsets', 'DaemonSet', Cpu], ['r/batch/v1/jobs', 'Job', Timer], ['r/batch/v1/cronjobs', 'CronJob', Clock], ['r/core/v1/pods', 'Pod', Boxes], ['r/apps/v1/replicasets', 'ReplicaSet', Copy]]],
  ['네트워크', [['network', '네트워크 3계층', Network], ['r/core/v1/services', 'Service', Share2], ['r/discovery.k8s.io/v1/endpointslices', 'EndpointSlice', Waypoints], ['r/networking.k8s.io/v1/ingresses', 'Ingress', Globe], ['r/gateway.networking.k8s.io/v1/gateways', 'Gateway API', Globe], ['r/networking.k8s.io/v1/networkpolicies', 'NetworkPolicy', Shield]]],
  ['스토리지', [['r/core/v1/persistentvolumeclaims', 'PVC', HardDrive], ['r/core/v1/persistentvolumes', 'PV', Archive], ['r/storage.k8s.io/v1/storageclasses', 'StorageClass', Database]]],
  ['구성·보안', [['r/core/v1/configmaps', 'ConfigMap', FileCog], ['r/core/v1/secrets', 'Secret', KeyRound], ['r/core/v1/serviceaccounts', 'ServiceAccount', UserCog], ['r/rbac.authorization.k8s.io/v1/rolebindings', 'RBAC 바인딩', Lock], ['access', '권한 조회', ShieldCheck], ['r/core/v1/resourcequotas', 'Quota · LimitRange', Gauge]]],
  ['도구', [['graph', '관계도 탐색', Share2], ['apply', 'YAML 적용', FileCode2], ['audit', 'KAC 감사 기록', History], ['settings', '설정', SettingsIcon]]],
];

function Shell() {
  const app = useApp(); const route = useRoute();
  const { session } = app;
  const [modeAsk, setModeAsk] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const here = route.path.join('/');
  useEffect(() => setNavOpen(false), [here]); // close the drawer after navigating

  if (app.authError) return <Gate title="KAC 접속 토큰이 필요합니다"><p>KAC 서버를 시작한 터미널에 출력된 <b>접속 주소(토큰 포함)</b>로 여세요.</p><Cmd cmd="npm start   # 또는 npm run sample (샘플 데이터)" /></Gate>;
  if (!session) return <Gate title="KAC 서버에 연결하는 중…" />;

  const page = (() => {
    const [a, ...rest] = route.path;
    if (a === 'learn') return <Learn path={rest} />; // the sandbox works without a cluster
    if (!session.connected && !['settings', 'audit'].includes(a)) return <NotConnected />;
    switch (a ?? 'overview') {
      case 'overview': return <Overview />;
      case 'r': return <ResourceList gvr={rest.join('/')} q={route.q} />;
      case 'o': return <ResourceDetail gvr={rest.slice(0, 3).join('/')} ns={rest[3] === '_' ? '' : rest[3]} name={rest[4]} />;
      case 'network': return <NetworkPage q={route.q} />;
      case 'topology': return <Topology q={route.q} />;
      case 'graph': return <GraphPage q={route.q} />;
      case 'diagnose': return <Diagnose />;
      case 'events': return <Events />;
      case 'usage': return <Usage />;
      case 'access': return <Access />;
      case 'apply': return <Apply q={route.q} />;
      case 'audit': return <Audit />;
      case 'settings': return <SettingsPage />;
      default: return <div className="page"><h1>없는 화면입니다</h1></div>;
    }
  })();

  return (
    <div className="shell" style={{ gridTemplateRows: `52px ${session.sample || session.mode === 'admin' ? 'auto' : '0px'} 1fr` }}>
      <header className="header">
        <button className="hbtn navtoggle" onClick={() => setNavOpen(!navOpen)} aria-label={navOpen ? '메뉴 닫기' : '메뉴 열기'} aria-expanded={navOpen} aria-controls="kac-nav">{navOpen ? <X size={16} /> : <Menu size={16} />}</button>
        <a className="brand" href="#/overview"><KacLogo /><div><b>HackNyang <span>KAC</span></b><small>Kubernetes Administration Center</small></div></a>
        <span className="hmeta" title={session.config.server ?? ''}>{session.version?.gitVersion ?? '미연결'}{session.user ? ` · ${session.user.username}` : ''}</span>
        <div className="grow" />
        {session.config.contexts.length > 0 && (
          <select aria-label="kubeconfig context" value={session.config.current ?? ''} onChange={async (e) => { await post('/context', { context: e.target.value }); app.reload(); }}>
            {session.config.contexts.map((c) => <option key={c.name} value={c.name}>⎈ {c.name}</option>)}
          </select>
        )}
        <select aria-label="네임스페이스" value={app.ns} onChange={(e) => app.setNs(e.target.value)}>
          <option value="">모든 네임스페이스</option>
          {app.namespaces.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <button className={`hbtn ${session.mode === 'admin' ? 'admin' : ''}`} onClick={() => (session.mode === 'admin' ? app.setMode('read') : setModeAsk(true))} title="읽기 전용 / 관리 모드 전환">
          {session.mode === 'admin' ? <><ShieldAlert size={15} />관리 모드</> : <><ShieldCheck size={15} />읽기 전용</>}
        </button>
        <button className="hbtn" onClick={() => app.setDensity(app.density === 'learn' ? 'ops' : 'learn')} title="설명 밀도: 입문(설명 표시) / 운영(설명 접기)">{app.density === 'learn' ? <><GraduationCap size={15} />입문</> : <><Wrench size={15} />운영</>}</button>
        <button className="hbtn" onClick={() => app.setTheme(app.theme === 'dark' ? 'light' : 'dark')} aria-label="테마 전환">{app.theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}</button>
      </header>
      <div style={{ gridColumn: '1 / 3' }}>
        {session.sample && <div className="banner sample" role="status"><b>샘플 데이터</b> 실제 클러스터가 아닌 KAC 내장 가짜 API 서버(Control Plane 1 + Worker 3 예시)입니다. 화면의 모든 값은 예시이며 실클러스터 검증이 아닙니다.</div>}
        {session.mode === 'admin' && <div className="banner admin" role="status"><ShieldAlert size={15} /><b>관리 모드</b> 변경 작업이 실제 클러스터({session.config.current})에 적용됩니다. 모든 변경은 감사 기록에 남습니다.</div>}
      </div>
      {navOpen && <div className="nav-scrim" onClick={() => setNavOpen(false)} aria-hidden />}
      <nav id="kac-nav" className={`sidebar nav ${navOpen ? 'open' : ''}`} aria-label="메뉴">
        {NAV.map(([h, items]) => (
          <div key={h}><h6>{h}</h6>{items.map(([to, label, I]) => <a key={to} href={'#/' + to} className={here === to || (here.startsWith(to + '/') && to !== 'r') || (to === 'learn' && here.startsWith('learn')) ? 'active' : ''}><I />{label}</a>)}</div>
        ))}
      </nav>
      <main className="main"><Suspense fallback={<div className="page"><Loading /></div>}>{page}</Suspense></main>
      {modeAsk && (
        <Modal title="관리 모드로 전환" onClose={() => setModeAsk(false)} footer={<><button className="btn" onClick={() => setModeAsk(false)}>취소</button><button className="btn primary" onClick={async () => { await app.setMode('admin'); setModeAsk(false); }}>관리 모드 켜기</button></>}>
          <p>관리 모드에서는 생성·수정·삭제·스케일·drain 같은 <b>변경 작업</b>이 context <b className="mono">{session.config.current}</b> 클러스터에 실제로 적용됩니다.</p>
          <ul className="small"><li>삭제·drain·replicas 0·RBAC·클러스터 범위·kube-system 변경은 이름 입력 확인을 한 번 더 요구합니다.</li><li>모든 변경은 KAC 감사 기록에 남습니다 (Secret 값 제외).</li><li>권한은 kubeconfig 자격 증명의 RBAC를 넘지 않습니다.</li></ul>
        </Modal>
      )}
      <Toasts />
    </div>
  );
}

function Gate({ title, children }: { title: string; children?: any }) {
  return <div style={{ display: 'grid', placeItems: 'center', height: '100vh', background: 'var(--navy)', color: '#fff' }}><div style={{ maxWidth: 520, textAlign: 'center' }}><CubeMascot size={120} /><h1 style={{ margin: '12px 0' }}>{title}</h1><div style={{ color: '#C9D2DE', textAlign: 'left' }}>{children}</div></div></div>;
}

function NotConnected() {
  const { session } = useApp();
  return (
    <div className="page"><div className="card" style={{ maxWidth: 760 }}><div className="card-b row" style={{ alignItems: 'flex-start', gap: 20 }}>
      <CubeMascot size={110} mood="alert" />
      <div className="stack" style={{ flex: 1, gap: 8 }}>
        <h1>클러스터에 연결되지 않았습니다</h1>
        <div className="alert err"><div className="mono small">{session?.error ?? '알 수 없는 오류'}</div></div>
        <p>KAC는 kubeconfig를 <b>읽기만</b> 합니다(덮어쓰지 않음). 사용할 kubeconfig를 지정해 다시 시작하세요.</p>
        <Cmd cmd="KAC_KUBECONFIG=~/.kube/kac-config npm start" />
        <p className="small muted">kubeconfig: {session?.config.source ?? '없음'} · 실제 클러스터 없이 화면을 보려면 <code>npm run sample</code> (샘플 데이터로 표시됨)</p>
        <p><a className="btn" href="#/learn">클러스터 없이 Cube 배움터에서 실습하기 →</a></p>
      </div>
    </div></div></div>
  );
}

export function App() { return <AppProvider><Shell /></AppProvider>; }
