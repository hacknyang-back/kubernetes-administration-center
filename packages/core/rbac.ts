// RBAC evaluation with the rules of the RBAC authorizer, used by the RBAC lab and to explain a
// real cluster's bindings. It is DERIVED: the real API server may also consult other authorizers
// (Node, Webhook, ABAC) — KAC's SelfSubjectAccessReview/SubjectAccessReview stays the authority.
// https://kubernetes.io/docs/reference/access-authn-authz/rbac/

export type Subject = { kind: 'User' | 'Group' | 'ServiceAccount'; name: string; namespace?: string };
export type Request = { user: string; groups?: string[]; verb: string; group: string; resource: string; subresource?: string; namespace?: string; name?: string };
export type RbacObjects = { roles: any[]; clusterroles: any[]; rolebindings: any[]; clusterrolebindings: any[] };
export type Grant = { binding: string; bindingKind: 'RoleBinding' | 'ClusterRoleBinding'; role: string; roleKind: 'Role' | 'ClusterRole'; rule: any; scope: string };
export type Decision = { allowed: boolean; grants: Grant[]; reason: string };

/** Identity of a ServiceAccount as the API server sees it. */
export function saIdentity(namespace: string, name: string) {
  return { user: `system:serviceaccount:${namespace}:${name}`, groups: ['system:serviceaccounts', `system:serviceaccounts:${namespace}`, 'system:authenticated'] };
}

function subjectMatches(s: any, user: string, groups: string[]) {
  if (s.kind === 'User') return s.name === user;
  if (s.kind === 'Group') return groups.includes(s.name);
  if (s.kind === 'ServiceAccount') return user === `system:serviceaccount:${s.namespace}:${s.name}`;
  return false;
}
const has = (list: string[] | undefined, v: string) => (list ?? []).includes('*') || (list ?? []).includes(v);
export function ruleMatches(rule: any, r: Request) {
  if (!has(rule.verbs, r.verb)) return false;
  if (!has(rule.apiGroups, r.group)) return false;
  const res = r.subresource ? `${r.resource}/${r.subresource}` : r.resource;
  const resources: string[] = rule.resources ?? [];
  if (!(resources.includes('*') || resources.includes(res) || (r.subresource && resources.includes(`*/${r.subresource}`)))) return false;
  // resourceNames restrict by object name; list/watch/create of a collection carry no name and so never match a named rule
  if (rule.resourceNames?.length) return !!r.name && rule.resourceNames.includes(r.name);
  return true;
}

export function authorize(o: RbacObjects, r: Request): Decision {
  const groups = r.groups ?? [];
  const grants: Grant[] = [];
  const roleRules = (ref: any, ns?: string) => ref.kind === 'ClusterRole'
    ? o.clusterroles.find((c) => c.metadata.name === ref.name)?.rules
    : o.roles.find((x) => x.metadata.name === ref.name && x.metadata.namespace === ns)?.rules;
  for (const b of o.clusterrolebindings) {
    if (!(b.subjects ?? []).some((s: any) => subjectMatches(s, r.user, groups))) continue;
    for (const rule of roleRules(b.roleRef) ?? []) if (ruleMatches(rule, r)) grants.push({ binding: b.metadata.name, bindingKind: 'ClusterRoleBinding', role: b.roleRef.name, roleKind: 'ClusterRole', rule, scope: '클러스터 전체' });
  }
  // a RoleBinding only grants inside its own namespace — never cluster-scoped resources
  if (r.namespace) for (const b of o.rolebindings.filter((x) => x.metadata.namespace === r.namespace)) {
    if (!(b.subjects ?? []).some((s: any) => subjectMatches(s, r.user, groups))) continue;
    for (const rule of roleRules(b.roleRef, b.metadata.namespace) ?? []) if (ruleMatches(rule, r)) grants.push({ binding: b.metadata.name, bindingKind: 'RoleBinding', role: b.roleRef.name, roleKind: b.roleRef.kind, rule, scope: `네임스페이스 ${b.metadata.namespace}` });
  }
  if (grants.length) return { allowed: true, grants, reason: `${grants[0].bindingKind} ${grants[0].binding} → ${grants[0].roleKind} ${grants[0].role}` };
  return { allowed: false, grants, reason: 'RBAC에는 거부 규칙이 없습니다. 이 요청과 맞는 허용 규칙이 어떤 바인딩에도 없어서 거부됩니다 (기본 거부).' };
}

export const canI = (r: Request) => {
  const res = `${r.resource}${r.subresource ? '/' + r.subresource : ''}${r.group ? '.' + r.group : ''}`;
  return `kubectl auth can-i ${r.verb} ${res}${r.name ? '/' + r.name : ''}${r.namespace ? ` -n ${r.namespace}` : ''} --as=${r.user}${(r.groups ?? []).filter((g) => !g.startsWith('system:')).map((g) => ` --as-group=${g}`).join('')}`;
};

/** Subject → binding → role graph for a namespace (plus cluster bindings), for the lab and real clusters. */
export function rbacGraph(o: RbacObjects, namespace: string | null) {
  const bindings = [...o.clusterrolebindings.map((b) => ({ b, kind: 'ClusterRoleBinding' as const })), ...o.rolebindings.filter((b) => !namespace || b.metadata.namespace === namespace).map((b) => ({ b, kind: 'RoleBinding' as const }))];
  const subjects = new Map<string, Subject>();
  for (const { b } of bindings) for (const s of b.subjects ?? []) subjects.set(`${s.kind}/${s.namespace ?? ''}/${s.name}`, s);
  const roles = new Map<string, { kind: string; name: string; namespace?: string; rules: any[] }>();
  for (const { b } of bindings) {
    const ref = b.roleRef; const ns = ref.kind === 'Role' ? b.metadata.namespace : undefined;
    const obj = ref.kind === 'ClusterRole' ? o.clusterroles.find((c) => c.metadata.name === ref.name) : o.roles.find((x) => x.metadata.name === ref.name && x.metadata.namespace === ns);
    roles.set(`${ref.kind}/${ns ?? ''}/${ref.name}`, { kind: ref.kind, name: ref.name, namespace: ns, rules: obj?.rules ?? [] });
  }
  return {
    subjects: [...subjects].map(([id, s]) => ({ id, ...s })),
    bindings: bindings.map(({ b, kind }) => ({ id: `${kind}/${b.metadata.namespace ?? ''}/${b.metadata.name}`, kind, name: b.metadata.name, namespace: b.metadata.namespace, subjects: (b.subjects ?? []).map((s: any) => `${s.kind}/${s.namespace ?? ''}/${s.name}`), role: `${b.roleRef.kind}/${b.roleRef.kind === 'Role' ? b.metadata.namespace : ''}/${b.roleRef.name}` })),
    roles: [...roles].map(([id, r]) => ({ id, ...r, missing: !(r.kind === 'ClusterRole' ? o.clusterroles : o.roles).some((x) => x.metadata.name === r.name) })),
  };
}

// ── lab
export type RbacLab = RbacObjects & { t: number; log: { t: number; text: string }[]; serviceaccounts: { namespace: string; name: string }[] };
export type RbacAction = { type: 'apply'; obj: any } | { type: 'delete'; kind: string; namespace?: string; name: string } | { type: 'reset' };
const m = (name: string, namespace?: string) => ({ name, ...(namespace ? { namespace } : {}), labels: { 'app.kubernetes.io/managed-by': 'hacknyang-kac' } });
const R = 'rbac.authorization.k8s.io/v1';
export function createRbacLab(): RbacLab {
  // cluster-admin and view exist in every cluster (bootstrap ClusterRoles); "view" here is abbreviated to the rules the lab needs
  return {
    t: 0, log: [], roles: [], rolebindings: [], clusterrolebindings: [], serviceaccounts: [{ namespace: 'dev', name: 'ci-bot' }, { namespace: 'dev', name: 'default' }],
    clusterroles: [
      { apiVersion: R, kind: 'ClusterRole', metadata: { name: 'cluster-admin' }, rules: [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }, { nonResourceURLs: ['*'], verbs: ['*'] }] },
      { apiVersion: R, kind: 'ClusterRole', metadata: { name: 'view' }, rules: [{ apiGroups: [''], resources: ['pods', 'services', 'configmaps', 'endpoints', 'persistentvolumeclaims'], verbs: ['get', 'list', 'watch'] }, { apiGroups: ['apps'], resources: ['deployments', 'replicasets', 'statefulsets', 'daemonsets'], verbs: ['get', 'list', 'watch'] }] },
    ],
  };
}
const CI = saIdentity('dev', 'ci-bot');
const ALICE = { user: 'alice', groups: ['dev-team', 'system:authenticated'] };
export type Probe = { id: string; who: string; req: Request; want: 'allow' | 'deny' };
export const PROBES: Probe[] = [
  { id: 'ci-get-pods', who: 'ci-bot (SA)', req: { ...CI, verb: 'list', group: '', resource: 'pods', namespace: 'dev' }, want: 'allow' },
  { id: 'ci-get-pods-prod', who: 'ci-bot (SA)', req: { ...CI, verb: 'list', group: '', resource: 'pods', namespace: 'prod' }, want: 'deny' },
  { id: 'ci-logs', who: 'ci-bot (SA)', req: { ...CI, verb: 'get', group: '', resource: 'pods', subresource: 'log', namespace: 'dev' }, want: 'deny' },
  { id: 'ci-update-deploy', who: 'ci-bot (SA)', req: { ...CI, verb: 'patch', group: 'apps', resource: 'deployments', namespace: 'dev' }, want: 'allow' },
  { id: 'ci-delete-deploy', who: 'ci-bot (SA)', req: { ...CI, verb: 'delete', group: 'apps', resource: 'deployments', namespace: 'dev' }, want: 'deny' },
  { id: 'ci-secrets', who: 'ci-bot (SA)', req: { ...CI, verb: 'get', group: '', resource: 'secrets', namespace: 'dev' }, want: 'deny' },
  { id: 'alice-list-deploy', who: 'alice (dev-team)', req: { ...ALICE, verb: 'list', group: 'apps', resource: 'deployments', namespace: 'dev' }, want: 'allow' },
  { id: 'alice-nodes', who: 'alice (dev-team)', req: { ...ALICE, verb: 'list', group: '', resource: 'nodes' }, want: 'allow' },
];
export const RBAC_LIBRARY: { id: string; title: string; why: string; obj: any }[] = [
  { id: 'role-pod-reader', title: 'Role pod-reader (dev)', why: 'Role은 네임스페이스 안의 권한 묶음입니다. 무엇을(resources), 어떻게(verbs) 할 수 있는지만 적고, 누구에게 주는지는 적지 않습니다.', obj: { apiVersion: R, kind: 'Role', metadata: m('pod-reader', 'dev'), rules: [{ apiGroups: [''], resources: ['pods'], verbs: ['get', 'list', 'watch'] }] } },
  { id: 'rb-ci-pod-reader', title: 'RoleBinding ci-bot → pod-reader', why: 'RoleBinding이 "누구에게"를 연결합니다. ServiceAccount 주체는 namespace를 꼭 적어야 합니다.', obj: { apiVersion: R, kind: 'RoleBinding', metadata: m('ci-bot-pod-reader', 'dev'), subjects: [{ kind: 'ServiceAccount', name: 'ci-bot', namespace: 'dev' }], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'pod-reader' } } },
  { id: 'role-deployer', title: 'Role deployer (dev) — 수정만, 삭제 없음', why: '최소 권한: 배포 파이프라인은 get/list/patch/update만 필요합니다. delete를 빼 두면 실수로 지우지 못합니다.', obj: { apiVersion: R, kind: 'Role', metadata: m('deployer', 'dev'), rules: [{ apiGroups: ['apps'], resources: ['deployments'], verbs: ['get', 'list', 'patch', 'update'] }] } },
  { id: 'rb-ci-deployer', title: 'RoleBinding ci-bot → deployer', why: '한 주체에 여러 바인딩을 붙이면 권한이 합쳐집니다(합집합). RBAC에는 "빼기"가 없습니다.', obj: { apiVersion: R, kind: 'RoleBinding', metadata: m('ci-bot-deployer', 'dev'), subjects: [{ kind: 'ServiceAccount', name: 'ci-bot', namespace: 'dev' }], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'deployer' } } },
  { id: 'rb-team-view', title: 'RoleBinding dev-team → ClusterRole view (dev)', why: 'ClusterRole을 RoleBinding으로 연결하면 그 네임스페이스 안에서만 적용됩니다. 공통 역할을 네임스페이스마다 재사용하는 표준 방법입니다.', obj: { apiVersion: R, kind: 'RoleBinding', metadata: m('dev-team-view', 'dev'), subjects: [{ kind: 'Group', name: 'dev-team', apiGroup: 'rbac.authorization.k8s.io' }], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'view' } } },
  { id: 'cr-node-reader', title: 'ClusterRole node-reader', why: 'Node는 클러스터 범위 리소스라 Role로는 다룰 수 없습니다. ClusterRole + ClusterRoleBinding이 필요합니다.', obj: { apiVersion: R, kind: 'ClusterRole', metadata: m('node-reader'), rules: [{ apiGroups: [''], resources: ['nodes'], verbs: ['get', 'list', 'watch'] }] } },
  { id: 'crb-team-nodes', title: 'ClusterRoleBinding dev-team → node-reader', why: 'ClusterRoleBinding은 모든 네임스페이스와 클러스터 범위 리소스에 적용됩니다. 넓으므로 꼭 필요한 곳에만 씁니다.', obj: { apiVersion: R, kind: 'ClusterRoleBinding', metadata: m('dev-team-node-reader'), subjects: [{ kind: 'Group', name: 'dev-team', apiGroup: 'rbac.authorization.k8s.io' }], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'node-reader' } } },
  { id: 'crb-ci-admin', title: '⚠ 위험: ci-bot에 cluster-admin', why: '"일단 되게 하자"로 자주 생기는 실수입니다. 모든 네임스페이스의 Secret 읽기·삭제까지 가능해집니다. 실습 후 반드시 지우세요.', obj: { apiVersion: R, kind: 'ClusterRoleBinding', metadata: m('ci-bot-cluster-admin'), subjects: [{ kind: 'ServiceAccount', name: 'ci-bot', namespace: 'dev' }], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'cluster-admin' } } },
];
const listOf = (st: RbacLab, kind: string) => ({ Role: st.roles, ClusterRole: st.clusterroles, RoleBinding: st.rolebindings, ClusterRoleBinding: st.clusterrolebindings } as any)[kind] as any[] | undefined;
export function rbacAct(prev: RbacLab, a: RbacAction): RbacLab {
  if (a.type === 'reset') return createRbacLab();
  const st: RbacLab = structuredClone(prev); st.t++;
  if (a.type === 'apply') {
    const o = a.obj; const list = listOf(st, o?.kind);
    if (!list || !o.metadata?.name) { st.log.push({ t: st.t, text: '거부: Role/ClusterRole/RoleBinding/ClusterRoleBinding만 적용할 수 있습니다' }); return st; }
    if (o.roleRef && o.metadata.name && list.some((x) => x.metadata.name === o.metadata.name && x.metadata.namespace === o.metadata.namespace && JSON.stringify(x.roleRef) !== JSON.stringify(o.roleRef))) { st.log.push({ t: st.t, text: `거부: 바인딩의 roleRef는 바꿀 수 없습니다(immutable). 지우고 다시 만드세요.` }); return st; }
    const idx = list.findIndex((x) => x.metadata.name === o.metadata.name && x.metadata.namespace === o.metadata.namespace);
    if (idx >= 0) list[idx] = o; else list.push(o);
    st.log.push({ t: st.t, text: `kubectl apply -f ${o.kind.toLowerCase()}-${o.metadata.name}.yaml` });
  } else {
    const list = listOf(st, a.kind)!; const i = list.findIndex((x) => x.metadata.name === a.name && x.metadata.namespace === a.namespace);
    if (i >= 0) list.splice(i, 1);
    st.log.push({ t: st.t, text: `kubectl delete ${a.kind.toLowerCase()} ${a.name}${a.namespace ? ` -n ${a.namespace}` : ''}` });
  }
  return st;
}
export const probeResult = (st: RbacLab, id: string) => authorize(st, PROBES.find((p) => p.id === id)!.req);
