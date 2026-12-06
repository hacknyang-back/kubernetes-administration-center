// "누가 무엇을 할 수 있나": SelfSubjectRulesReview (내 권한) + SubjectAccessReview (다른 주체).
import { useState } from 'react';
import { Search } from 'lucide-react';
import { useApp, useFetch } from '../lib/state.tsx';
import { post } from '../lib/api.ts';
import { Card, ErrorBox, Loading, Health, Learn, Cmd, Src } from '../components/ui.tsx';

export function Access() {
  const app = useApp();
  const ns = app.ns || 'default';
  const { data, error, loading } = useFetch<any>(`/permissions?namespace=${encodeURIComponent(ns)}`, [ns]);
  const [f, setF] = useState({ user: '', groups: '', verb: 'get', group: '', resource: 'pods', namespace: ns, name: '' });
  const [res, setRes] = useState<any>(null); const [err, setErr] = useState<any>(null);
  const subject = f.user.trim();
  const check = async () => { setErr(null); setRes(null); try { setRes(await post('/access-review', { ...f, user: subject || undefined, groups: f.groups ? f.groups.split(',').map((x) => x.trim()) : [] })); } catch (e) { setErr(e); } };
  return (
    <div className="page">
      <div className="page-head"><div className="title"><h1>권한 조회</h1><p>현재 자격 증명({app.session?.user?.username ?? '알 수 없음'})의 권한과, 다른 사용자·ServiceAccount가 특정 작업을 할 수 있는지 API Server에 직접 물어봅니다. KAC 버튼의 활성/비활성도 이 결과를 따릅니다.</p></div></div>
      <div className="grid g2">
        <Card title="누가 무엇을 할 수 있나 (AccessReview)">
          <div className="grid g2" style={{ gap: 8 }}>
            <label className="f">주체 (비우면 나)<input className="input mono" value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} placeholder="system:serviceaccount:kac-demo:default" /></label>
            <label className="f">그룹 (쉼표)<input className="input mono" value={f.groups} onChange={(e) => setF({ ...f, groups: e.target.value })} /></label>
            <label className="f">동사(verb)<select className="input" value={f.verb} onChange={(e) => setF({ ...f, verb: e.target.value })}>{['get', 'list', 'watch', 'create', 'update', 'patch', 'delete', 'deletecollection', 'escalate', 'bind', 'impersonate'].map((v) => <option key={v}>{v}</option>)}</select></label>
            <label className="f">API 그룹 (core는 비움)<input className="input mono" value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} placeholder="apps" /></label>
            <label className="f">리소스<input className="input mono" value={f.resource} onChange={(e) => setF({ ...f, resource: e.target.value })} placeholder="deployments" /></label>
            <label className="f">네임스페이스<input className="input mono" value={f.namespace} onChange={(e) => setF({ ...f, namespace: e.target.value })} /></label>
          </div>
          <div className="row" style={{ marginTop: 10 }}><button className="btn primary" onClick={check}><Search />확인</button><span className="small muted">{subject ? 'SubjectAccessReview (subjectaccessreviews create 권한 필요)' : 'SelfSubjectAccessReview'}</span></div>
          <ErrorBox error={err} what="AccessReview" />
          {res && <div className={`alert ${res.allowed ? 'ok' : 'warn'}`} style={{ marginTop: 10 }}><div><div className="ttl">{res.allowed ? '허용됨' : res.denied ? '명시적으로 거부됨' : '허용되지 않음'}</div><div className="small">{res.reason || '사유 없음'}{res.evaluationError && ` · 평가 오류: ${res.evaluationError}`}</div></div></div>}
          <div style={{ marginTop: 10 }}><Cmd cmd={`kubectl auth can-i ${f.verb} ${f.resource}${f.group ? '.' + f.group : ''} -n ${f.namespace}${subject ? ` --as=${subject}` : ''}`} /></div>
        </Card>
        <Card title={`내 권한 — ${ns} (SelfSubjectRulesReview)`}>
          <ErrorBox error={error} what="권한 규칙" />{loading && !data && <Loading />}
          {data && <>
            {data.incomplete && <div className="alert warn"><div>규칙 목록이 불완전합니다(웹훅 인가 등). 실제 허용 여부는 AccessReview로 확인하세요. {data.evaluationError}</div></div>}
            <table className="t"><thead><tr><th>verbs</th><th>apiGroups</th><th>resources</th></tr></thead><tbody>
              {(data.resourceRules ?? []).map((r: any, i: number) => <tr key={i}><td className="mono small">{r.verbs.join(', ')}</td><td className="mono small">{(r.apiGroups ?? []).map((g: string) => g || 'core').join(', ')}</td><td className="mono small">{(r.resources ?? []).join(', ')}{r.resourceNames?.length ? ` (${r.resourceNames.join(',')})` : ''}</td></tr>)}
            </tbody></table>
            <div className="small" style={{ marginTop: 6 }}>쓰기 권한: <Health h={app.can('patch', 'apps', 'deployments') ? 'ok' : 'warn'}>{app.can('patch', 'apps', 'deployments') ? 'Deployment 수정 가능' : 'Deployment 수정 불가'}</Health></div>
          </>}
        </Card>
      </div>
      <RbacGraphCard ns={ns} />
      <div style={{ marginTop: 12 }}><Learn refs={['k8s-rbac', 'k8s-access-review', 'k8s-sa']}>RBAC는 <b>Role/ClusterRole</b>(무엇을)과 <b>RoleBinding/ClusterRoleBinding</b>(누구에게)으로 구성됩니다. ServiceAccount 주체 이름은 <code>system:serviceaccount:&lt;ns&gt;:&lt;name&gt;</code>입니다. KAC 전용 최소 권한 예시는 <code>deploy/rbac/</code>에 있습니다.</Learn></div>
    </div>
  );
}

/** Subject → binding → role map of the real cluster (RBAC objects only — other authorizers are not shown). */
function RbacGraphCard({ ns }: { ns: string }) {
  const { data, error } = useFetch<any>(`/rbac/graph?namespace=${encodeURIComponent(ns)}`, [ns]);
  const [system, setSystem] = useState(false);
  const isSys = (name: string) => name.startsWith('system:') || name.startsWith('kubeadm:');
  const bindings = (data?.bindings ?? []).filter((b: any) => system || !isSys(b.name));
  const roleOf = (id: string) => data.roles.find((r: any) => r.id === id);
  return (
    <div style={{ marginTop: 12 }}><Card title={<div className="row"><h3>RBAC 관계도 — {ns} + 클러스터 바인딩</h3><Src s="derived" title="Role/Binding 객체로 구성. Node·Webhook 인가기 등 다른 인가 경로는 포함하지 않음" /></div>}
      actions={<><label className="check small"><input type="checkbox" checked={system} onChange={(e) => setSystem(e.target.checked)} />system: 바인딩 포함</label><a className="btn sm" href="#/learn/rbac">배움터: RBAC 실험실 →</a></>}>
      <ErrorBox error={error} what="RBAC 객체" />
      {data?.unavailable?.length > 0 && <div className="alert warn"><div className="small">읽을 권한이 없어 일부를 빼고 그렸습니다: {data.unavailable.join(', ')}</div></div>}
      {data && <table className="t compact"><thead><tr><th>주체 (누구)</th><th>바인딩</th><th>역할</th><th>규칙 요약</th></tr></thead><tbody>
        {bindings.map((b: any) => { const r = roleOf(b.role); return <tr key={b.id}>
          <td className="mono small">{b.subjects.map((s: string) => { const [k, n, name] = s.split('/'); return `${k === 'ServiceAccount' ? 'SA' : k} ${n ? n + '/' : ''}${name}`; }).join(', ') || '—'}</td>
          <td className="small"><span className="badge outline">{b.kind === 'RoleBinding' ? 'RB' : 'CRB'}</span> <span className="mono">{b.name}</span></td>
          <td className="small">{r?.kind} <span className="mono">{r?.name}</span>{r?.missing && <Health h="err">없는 역할</Health>}</td>
          <td className="mono small">{(r?.rules ?? []).slice(0, 2).map((x: any) => `${(x.verbs ?? []).join(',')} ${(x.resources ?? x.nonResourceURLs ?? []).join(',')}`).join(' · ')}{(r?.rules?.length ?? 0) > 2 ? ` 외 ${r.rules.length - 2}` : ''}</td>
        </tr>; })}
        {!bindings.length && <tr><td colSpan={4} className="small muted">표시할 바인딩이 없습니다{system ? '' : ' (system: 바인딩은 숨김)'}.</td></tr>}
      </tbody></table>}
    </Card></div>
  );
}
