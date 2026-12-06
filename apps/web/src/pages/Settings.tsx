import { useApp } from '../lib/state.tsx';
import { post } from '../lib/api.ts';
import { Card, Cmd, Learn } from '../components/ui.tsx';
import { KacLogo, CubeMascot } from '../components/Cube.tsx';

export function SettingsPage() {
  const app = useApp(); const s = app.session;
  return (
    <div className="page">
      <div className="page-head"><div className="title"><h1>설정</h1><p>클러스터 연결, 작업 모드, 화면 설정입니다.</p></div></div>
      <div className="grid g2">
        <Card title="클러스터 연결 (kubeconfig)">
          <div className="kv"><dt>kubeconfig</dt><dd className="mono">{s?.config.source ?? '없음'}</dd><dt>context</dt><dd className="mono">{s?.config.current ?? '—'}</dd><dt>API Server</dt><dd className="mono">{s?.config.server ?? '—'}</dd><dt>사용자</dt><dd className="mono">{s?.user?.username ?? '—'}</dd></div>
          <table className="t" style={{ marginTop: 10 }}><thead><tr><th>context</th><th>cluster</th><th>기본 ns</th><th /></tr></thead><tbody>
            {s?.config.contexts.map((c) => <tr key={c.name}><td className="mono">{c.name}</td><td className="mono small">{c.cluster}</td><td className="small">{c.namespace ?? '—'}</td><td>{c.name === s.config.current ? <span className="badge brand">사용 중</span> : <button className="btn sm" onClick={async () => { await post('/context', { context: c.name }); app.reload(); }}>전환</button>}</td></tr>)}
          </tbody></table>
          <p className="small muted" style={{ marginTop: 8 }}>KAC는 kubeconfig를 읽기만 합니다. 인증서·토큰·exec 플러그인은 서버에서만 사용되고 브라우저·로그에 노출되지 않습니다. context를 바꾸면 읽기 전용 모드로 돌아갑니다.</p>
          <Cmd cmd="KAC_KUBECONFIG=/path/to/kubeconfig KAC_CONTEXT=<context> npm start" />
        </Card>
        <div className="stack">
          <Card title="작업 모드">
            <p>현재: <b>{s?.mode === 'admin' ? '관리 모드' : '읽기 전용 모드'}</b></p>
            <p className="small">KAC는 항상 읽기 전용으로 시작합니다. 변경 작업은 상단의 모드 버튼으로 관리 모드를 켠 뒤에만 가능하며, dry-run(미리보기)은 읽기 전용에서도 쓸 수 있습니다.</p>
          </Card>
          <Card title="화면">
            <div className="row"><span>테마</span><button className={`btn sm ${app.theme === 'light' ? 'primary' : ''}`} onClick={() => app.setTheme('light')}>Light</button><button className={`btn sm ${app.theme === 'dark' ? 'primary' : ''}`} onClick={() => app.setTheme('dark')}>Dark</button></div>
            <div className="row" style={{ marginTop: 8 }}><span>설명 밀도</span><button className={`btn sm ${app.density === 'learn' ? 'primary' : ''}`} onClick={() => app.setDensity('learn')}>입문 (개념 설명 표시)</button><button className={`btn sm ${app.density === 'ops' ? 'primary' : ''}`} onClick={() => app.setDensity('ops')}>운영 (설명 접기)</button></div>
            <Learn>이 상자처럼 점선 테두리의 개념 설명은 “운영” 모드에서 숨겨집니다.</Learn>
          </Card>
          <Card title="정보"><div className="row" style={{ gap: 14 }}><KacLogo size={44} /><CubeMascot size={64} /><div><b>HackNyang KAC</b> 0.1.0<div className="small muted">Cube (큐브) — 클러스터를 조율하는 오케스트레이션냥</div><div className="small muted">Kubernetes는 The Linux Foundation의 상표이며, KAC는 설명 목적으로만 명칭을 사용합니다.</div></div></div></Card>
        </div>
      </div>
    </div>
  );
}
