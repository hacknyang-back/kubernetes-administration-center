import type { ReactNode } from 'react';
import { podView, healthOf } from '../../../../packages/core/podstatus.ts';
import { selectorString } from '../../../../packages/core/selector.ts';
import { nodeRoles } from '../../../../packages/core/cluster.ts';
import { Health, age } from '../components/ui.tsx';

export type Col = { h: string; f: (o: any) => ReactNode; mono?: boolean };
const ready = (a = 0, b = 0) => <Health h={b === 0 ? 'idle' : a >= b ? 'ok' : 'warn'}>{a}/{b}</Health>;
const cond = (o: any, t: string) => (o.status?.conditions ?? []).find((c: any) => c.type === t);

export const COLUMNS: Record<string, Col[]> = {
  Pod: [
    { h: '상태', f: (o) => { const v = podView(o); return <Health h={v.health}>{v.status}</Health>; } },
    { h: 'Ready', f: (o) => podView(o).ready }, { h: '재시작', f: (o) => podView(o).restarts },
    { h: 'Pod IP', f: (o) => <>{(o.status?.podIPs ?? []).map((x: any) => x.ip).join(', ') || o.status?.podIP || '—'}{o.spec?.hostNetwork && <span className="badge outline" title="노드 IP를 공유">host</span>}</>, mono: true },
    { h: '노드', f: (o) => o.spec?.nodeName ?? <span className="muted">미배치</span>, mono: true },
  ],
  Deployment: [{ h: 'Ready', f: (o) => ready(o.status?.readyReplicas, o.spec?.replicas) }, { h: '최신', f: (o) => o.status?.updatedReplicas ?? 0 }, { h: '가용', f: (o) => o.status?.availableReplicas ?? 0 }, { h: '리비전', f: (o) => o.metadata.annotations?.['deployment.kubernetes.io/revision'] ?? '—' }, { h: '이미지', f: (o) => o.spec?.template?.spec?.containers?.map((c: any) => c.image).join(', '), mono: true },
    { h: '진행', f: (o) => { const p = cond(o, 'Progressing'); return p?.reason === 'ProgressDeadlineExceeded' ? <Health h="err">정체</Health> : p?.reason ?? '—'; } }],
  StatefulSet: [{ h: 'Ready', f: (o) => ready(o.status?.readyReplicas, o.spec?.replicas) }, { h: 'Service', f: (o) => o.spec?.serviceName, mono: true }, { h: '이미지', f: (o) => o.spec?.template?.spec?.containers?.map((c: any) => c.image).join(', '), mono: true }],
  DaemonSet: [{ h: 'Ready', f: (o) => ready(o.status?.numberReady, o.status?.desiredNumberScheduled) }, { h: '노드 선택', f: (o) => Object.entries(o.spec?.template?.spec?.nodeSelector ?? {}).map(([k, v]) => `${k}=${v}`).join(',') || '—', mono: true }],
  ReplicaSet: [{ h: 'Ready', f: (o) => ready(o.status?.readyReplicas, o.spec?.replicas) }, { h: '리비전', f: (o) => o.metadata.annotations?.['deployment.kubernetes.io/revision'] ?? '—' }, { h: '소유자', f: (o) => o.metadata.ownerReferences?.[0]?.name ?? '—', mono: true }],
  Job: [{ h: '완료', f: (o) => `${o.status?.succeeded ?? 0}/${o.spec?.completions ?? 1}` }, { h: '상태', f: (o) => cond(o, 'Failed')?.status === 'True' ? <Health h="err">Failed</Health> : cond(o, 'Complete')?.status === 'True' ? <Health h="idle">Complete</Health> : <Health h="info">Running</Health> }],
  CronJob: [{ h: '일정', f: (o) => o.spec?.schedule, mono: true }, { h: '중지', f: (o) => (o.spec?.suspend ? '예' : '아니오') }, { h: '마지막 실행', f: (o) => age(o.status?.lastScheduleTime) }],
  Service: [{ h: '타입', f: (o) => (o.spec?.clusterIP === 'None' ? 'Headless' : o.spec?.type) }, { h: 'Cluster IP', f: (o) => (o.spec?.clusterIPs ?? [o.spec?.clusterIP]).join(', '), mono: true }, { h: '포트', f: (o) => (o.spec?.ports ?? []).map((p: any) => `${p.port}${p.nodePort ? ':' + p.nodePort : ''}/${p.protocol ?? 'TCP'}`).join(', '), mono: true }, { h: 'selector', f: (o) => selectorString(o.spec?.selector) || <span className="muted">없음</span>, mono: true }],
  EndpointSlice: [{ h: 'Service', f: (o) => o.metadata.labels?.['kubernetes.io/service-name'] ?? '—', mono: true }, { h: '주소 타입', f: (o) => o.addressType }, { h: 'Ready/전체', f: (o) => { const e = o.endpoints ?? []; return ready(e.filter((x: any) => x.conditions?.ready !== false).length, e.length); } }],
  Ingress: [{ h: 'Class', f: (o) => o.spec?.ingressClassName ?? '—' }, { h: '호스트', f: (o) => (o.spec?.rules ?? []).map((r: any) => r.host ?? '*').join(', '), mono: true }, { h: '주소', f: (o) => (o.status?.loadBalancer?.ingress ?? []).map((i: any) => i.ip ?? i.hostname).join(', ') || <span className="muted">미할당</span> }],
  NetworkPolicy: [{ h: 'podSelector', f: (o) => selectorString(o.spec?.podSelector) || '(모든 Pod)', mono: true }, { h: '방향', f: (o) => (o.spec?.policyTypes ?? ['Ingress']).join(', ') }, { h: '규칙', f: (o) => `in ${(o.spec?.ingress ?? []).length} · out ${(o.spec?.egress ?? []).length}` }],
  PersistentVolumeClaim: [{ h: '상태', f: (o) => <Health h={o.status?.phase === 'Bound' ? 'ok' : 'warn'}>{o.status?.phase}</Health> }, { h: 'StorageClass', f: (o) => o.spec?.storageClassName ?? '(기본)', mono: true }, { h: '요청', f: (o) => o.spec?.resources?.requests?.storage }, { h: 'PV', f: (o) => o.spec?.volumeName ?? '—', mono: true }],
  PersistentVolume: [{ h: '상태', f: (o) => <Health h={o.status?.phase === 'Bound' ? 'ok' : o.status?.phase === 'Available' ? 'info' : 'warn'}>{o.status?.phase}</Health> }, { h: '용량', f: (o) => o.spec?.capacity?.storage }, { h: 'Claim', f: (o) => (o.spec?.claimRef ? `${o.spec.claimRef.namespace}/${o.spec.claimRef.name}` : '—'), mono: true }, { h: '회수 정책', f: (o) => o.spec?.persistentVolumeReclaimPolicy }],
  StorageClass: [{ h: '프로비저너', f: (o) => o.provisioner, mono: true }, { h: '바인딩', f: (o) => o.volumeBindingMode ?? 'Immediate' }, { h: '확장', f: (o) => (o.allowVolumeExpansion ? '가능' : '불가') }, { h: '기본', f: (o) => (o.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true' ? <span className="badge brand">기본</span> : '') }],
  Node: [
    { h: '상태', f: (o) => { const r = cond(o, 'Ready')?.status === 'True'; return <Health h={!r ? 'err' : o.spec?.unschedulable ? 'warn' : 'ok'}>{r ? (o.spec?.unschedulable ? 'Ready·cordon' : 'Ready') : 'NotReady'}</Health>; } },
    { h: '역할', f: (o) => nodeRoles(o).join(', ') || <span className="muted">—</span> },
    { h: 'InternalIP', f: (o) => (o.status?.addresses ?? []).filter((a: any) => a.type === 'InternalIP').map((a: any) => a.address).join(', '), mono: true },
    { h: 'kubelet', f: (o) => o.status?.nodeInfo?.kubeletVersion, mono: true }, { h: 'taint', f: (o) => (o.spec?.taints ?? []).length || '—' },
  ],
  Namespace: [{ h: '상태', f: (o) => o.status?.phase }, { h: 'Pod Security', f: (o) => ['enforce', 'audit', 'warn'].map((m) => o.metadata.labels?.[`pod-security.kubernetes.io/${m}`] && `${m}=${o.metadata.labels[`pod-security.kubernetes.io/${m}`]}`).filter(Boolean).join(' · ') || <span className="muted">미설정</span> }],
  ConfigMap: [{ h: '키', f: (o) => Object.keys(o.data ?? {}).length + Object.keys(o.binaryData ?? {}).length }],
  Secret: [{ h: '타입', f: (o) => o.type, mono: true }, { h: '키', f: (o) => Object.keys(o.data ?? {}).length }],
  ServiceAccount: [{ h: 'Secret', f: (o) => (o.secrets ?? []).length }],
  RoleBinding: [{ h: 'Role', f: (o) => `${o.roleRef?.kind}/${o.roleRef?.name}`, mono: true }, { h: '대상', f: (o) => (o.subjects ?? []).map((s: any) => `${s.kind}:${s.name}`).join(', '), mono: true }],
  ClusterRoleBinding: [{ h: 'Role', f: (o) => `${o.roleRef?.kind}/${o.roleRef?.name}`, mono: true }, { h: '대상', f: (o) => (o.subjects ?? []).map((s: any) => `${s.kind}:${s.namespace ? s.namespace + '/' : ''}${s.name}`).join(', '), mono: true }],
  HorizontalPodAutoscaler: [{ h: '대상', f: (o) => `${o.spec?.scaleTargetRef?.kind}/${o.spec?.scaleTargetRef?.name}`, mono: true }, { h: 'min/max', f: (o) => `${o.spec?.minReplicas ?? 1}/${o.spec?.maxReplicas}` }, { h: '현재', f: (o) => o.status?.currentReplicas ?? '—' }],
  PodDisruptionBudget: [{ h: 'min/max', f: (o) => o.spec?.minAvailable ?? `maxUnavailable ${o.spec?.maxUnavailable}` }, { h: '허용 중단', f: (o) => <Health h={(o.status?.disruptionsAllowed ?? 0) > 0 ? 'ok' : 'warn'}>{o.status?.disruptionsAllowed ?? 0}</Health> }],
  ResourceQuota: [{ h: '사용/한도', f: (o) => Object.entries(o.status?.hard ?? {}).map(([k, v]) => `${k}: ${o.status?.used?.[k] ?? 0}/${v}`).join(' · '), mono: true }],
};
export { healthOf };
