// Storage sandbox (concept model): StorageClass, PV, PVC, binding, dynamic provisioning,
// WaitForFirstConsumer, PVC protection, reclaim policy, ReadWriteOnce attach.
// https://kubernetes.io/docs/concepts/storage/persistent-volumes/
// https://kubernetes.io/docs/concepts/storage/storage-classes/
import type { SimEvent, Actor } from './sim.ts';

export type SC = { name: string; provisioner: string; bindingMode: 'Immediate' | 'WaitForFirstConsumer'; reclaimPolicy: 'Delete' | 'Retain'; isDefault: boolean };
export type PV = { name: string; capacity: number; accessModes: string[]; storageClassName: string; phase: 'Available' | 'Bound' | 'Released'; claim: string | null; reclaimPolicy: 'Delete' | 'Retain'; dynamic: boolean; node: string | null; data: string[] };
export type PVC = { name: string; request: number; accessModes: string[]; storageClassName: string; phase: 'Pending' | 'Bound'; volume: string | null; selectedNode: string | null; deleting: boolean; provisioningAt: number | null; notes: string[] };
export type SPod = { name: string; pvc: string; node: string | null; status: 'Pending' | 'ContainerCreating' | 'Running' | 'Terminating'; since: number; created: number; notes: string[] };
export type StorageState = { t: number; seq: number; nodes: { name: string; zone: string }[]; scs: SC[]; pvs: PV[]; pvcs: PVC[]; pods: SPod[]; log: SimEvent[] };
export type StorageAction =
  | { type: 'createPV'; name: string; capacity: number; accessModes: string[]; storageClassName: string; reclaimPolicy: 'Delete' | 'Retain' }
  | { type: 'createPVC'; name: string; request: number; accessModes?: string[]; storageClassName?: string }
  | { type: 'deletePVC'; name: string }
  | { type: 'deletePV'; name: string }
  | { type: 'createPod'; name: string; pvc: string; node?: string }
  | { type: 'deletePod'; name: string }
  | { type: 'write'; pod: string; text: string }
  | { type: 'reset' };

export const NO_PROVISIONER = 'kubernetes.io/no-provisioner';
export function createStorage(): StorageState {
  return {
    t: 0, seq: 0, log: [], pvs: [], pvcs: [], pods: [],
    nodes: [{ name: 'worker-1', zone: 'zone-a' }, { name: 'worker-2', zone: 'zone-b' }],
    scs: [
      { name: 'fast', provisioner: 'csi.example.com', bindingMode: 'Immediate', reclaimPolicy: 'Delete', isDefault: true },
      { name: 'local-wffc', provisioner: 'local.csi.example.com', bindingMode: 'WaitForFirstConsumer', reclaimPolicy: 'Delete', isDefault: false },
      { name: 'archive', provisioner: 'csi.example.com', bindingMode: 'Immediate', reclaimPolicy: 'Retain', isDefault: false },
    ],
  };
}

function log(st: StorageState, actor: Actor, kind: SimEvent['kind'], type: SimEvent['type'], reason: string, object: string, message: string, node?: string) {
  st.log.push({ t: st.t, actor, kind, type, reason, object, message, node });
  if (st.log.length > 400) st.log.splice(0, st.log.length - 400);
}
const once = (notes: string[], k: string) => (notes.includes(k) ? false : (notes.push(k), true));
const covers = (pv: PV, modes: string[]) => modes.every((m) => pv.accessModes.includes(m));

export function storageAct(prev: StorageState, a: StorageAction): StorageState {
  if (a.type === 'reset') return createStorage();
  const st: StorageState = structuredClone(prev);
  switch (a.type) {
    case 'createPV': {
      if (st.pvs.some((p) => p.name === a.name)) return st;
      st.pvs.push({ name: a.name, capacity: a.capacity, accessModes: a.accessModes, storageClassName: a.storageClassName, phase: 'Available', claim: null, reclaimPolicy: a.reclaimPolicy, dynamic: false, node: null, data: [] });
      log(st, 'user', 'step', 'Normal', 'Apply', `PersistentVolume/${a.name}`, `kubectl apply -f ${a.name}.yaml (관리자가 미리 만든 정적 PV ${a.capacity}Gi, storageClassName: "${a.storageClassName}")`); break;
    }
    case 'createPVC': {
      if (st.pvcs.some((p) => p.name === a.name)) return st;
      // DefaultStorageClass admission: an omitted class gets the default; an explicit "" means "static PVs only"
      const omitted = a.storageClassName === undefined; const def = st.scs.find((s) => s.isDefault);
      const cls = omitted ? def?.name ?? '' : a.storageClassName!;
      st.pvcs.push({ name: a.name, request: a.request, accessModes: a.accessModes ?? ['ReadWriteOnce'], storageClassName: cls, phase: 'Pending', volume: null, selectedNode: null, deleting: false, provisioningAt: null, notes: [] });
      log(st, 'user', 'step', 'Normal', 'Apply', `PersistentVolumeClaim/${a.name}`, `kubectl apply -f ${a.name}.yaml (요청 ${a.request}Gi, storageClassName: ${omitted ? '생략' : `"${cls}"`})`);
      if (omitted && def) log(st, 'api-server', 'step', 'Normal', 'DefaultStorageClass', `PersistentVolumeClaim/${a.name}`, `storageClassName이 생략되어 admission이 기본 StorageClass "${def.name}"을 채움`);
      break;
    }
    case 'deletePVC': {
      const c = st.pvcs.find((p) => p.name === a.name); if (!c || c.deleting) return st;
      c.deleting = true;
      log(st, 'user', 'step', 'Normal', 'Delete', `PersistentVolumeClaim/${a.name}`, `kubectl delete pvc ${a.name}`);
      protectionAndReclaim(st); break;
    }
    case 'deletePV': {
      st.pvs = st.pvs.filter((p) => p.name !== a.name);
      log(st, 'user', 'step', 'Normal', 'Delete', `PersistentVolume/${a.name}`, `kubectl delete pv ${a.name} (관리자 수동 정리 — 실제 디스크는 스토리지에서 따로 지워야 할 수 있음)`); break;
    }
    case 'createPod': {
      if (st.pods.some((p) => p.name === a.name && p.status !== 'Terminating')) return st;
      st.pods = st.pods.filter((p) => p.name !== a.name);
      st.pods.push({ name: a.name, pvc: a.pvc, node: null, status: 'Pending', since: st.t, created: st.t, notes: a.node ? [`want:${a.node}`] : [] });
      log(st, 'user', 'step', 'Normal', 'Apply', `Pod/${a.name}`, `kubectl apply -f ${a.name}.yaml (volumes: persistentVolumeClaim.claimName=${a.pvc}${a.node ? `, nodeName 힌트 ${a.node}` : ''})`); break;
    }
    case 'deletePod': {
      const p = st.pods.find((x) => x.name === a.name && x.status !== 'Terminating'); if (!p) return st;
      p.status = 'Terminating'; p.since = st.t;
      log(st, 'user', 'step', 'Normal', 'Delete', `Pod/${a.name}`, `kubectl delete pod ${a.name}`); break;
    }
    case 'write': {
      const p = st.pods.find((x) => x.name === a.pod && x.status === 'Running'); const c = p && st.pvcs.find((x) => x.name === p.pvc); const v = c && st.pvs.find((x) => x.name === c.volume);
      if (!v) return st;
      v.data.push(a.text);
      log(st, 'user', 'step', 'Normal', 'Write', `Pod/${a.pod}`, `kubectl exec ${a.pod} -- sh -c 'echo "${a.text}" >> /data/log.txt'  → PV ${v.name}에 저장`); break;
    }
  }
  return st;
}

export function storageTick(prev: StorageState): StorageState {
  const st: StorageState = structuredClone(prev); st.t++;
  scheduler(st); binder(st); provisioner(st); kubelet(st); protectionAndReclaim(st);
  return st;
}
export const runStorage = (st: StorageState, n: number) => { for (let i = 0; i < n; i++) st = storageTick(st); return st; };

function binder(st: StorageState) {
  for (const c of st.pvcs.filter((x) => x.phase === 'Pending' && !x.deleting)) {
    const sc = st.scs.find((s) => s.name === c.storageClassName);
    const obj = `PersistentVolumeClaim/${c.name}`;
    if (c.storageClassName && !sc) { if (once(c.notes, 'nosc')) log(st, 'controller-manager', 'event', 'Warning', 'ProvisioningFailed', obj, `storageclass.storage.k8s.io "${c.storageClassName}" not found`); continue; }
    if (sc?.bindingMode === 'WaitForFirstConsumer' && !c.selectedNode) { if (once(c.notes, 'wffc')) log(st, 'controller-manager', 'event', 'Normal', 'WaitForFirstConsumer', obj, 'waiting for first consumer to be created before binding'); continue; }
    // static binding: smallest Available PV of the same class that satisfies size and access modes
    const pv = st.pvs.filter((v) => v.phase === 'Available' && v.storageClassName === c.storageClassName && covers(v, c.accessModes) && v.capacity >= c.request && (!c.selectedNode || !v.node || v.node === c.selectedNode)).sort((a, b) => a.capacity - b.capacity)[0];
    if (pv) { bind(st, c, pv, '조건(클래스·접근 모드·용량 ≥ 요청)을 만족하는 가장 작은 PV'); continue; }
    if (sc && sc.provisioner !== NO_PROVISIONER) {
      if (c.provisioningAt === null) { c.provisioningAt = st.t; log(st, 'controller-manager', 'event', 'Normal', 'ExternalProvisioning', obj, `Waiting for a volume to be created either by the external provisioner "${sc.provisioner}" or manually by the system administrator. If volume creation is delayed, please verify that the provisioner is running and correctly registered.`); }
      continue;
    }
    if (once(c.notes, 'nopv')) log(st, 'controller-manager', 'event', 'Normal', 'FailedBinding', obj, 'no persistent volumes available for this claim and no storage class is set');
  }
}
function bind(st: StorageState, c: PVC, pv: PV, why: string) {
  pv.phase = 'Bound'; pv.claim = c.name; c.phase = 'Bound'; c.volume = pv.name;
  log(st, 'controller-manager', 'step', 'Normal', 'Bound', `PersistentVolumeClaim/${c.name}`, `PV ${pv.name}(${pv.capacity}Gi)와 1:1 바인딩 — ${why}. claimRef ↔ volumeName이 서로를 가리킴`);
}

function provisioner(st: StorageState) {
  for (const c of st.pvcs.filter((x) => x.phase === 'Pending' && x.provisioningAt !== null && st.t - x.provisioningAt >= 1 && !x.deleting)) {
    const sc = st.scs.find((s) => s.name === c.storageClassName)!;
    st.seq++; const h = (n: number) => ((st.seq * n) >>> 0).toString(16).padStart(8, '0');
    const name = `pvc-${h(2654435761)}-${h(40503).slice(0, 4)}-4${h(97).slice(0, 3)}-8${h(31).slice(0, 3)}-${h(2246822519)}${h(3266489917).slice(0, 4)}`; // CSI external-provisioner names PVs pvc-<PVC UID>
    log(st, 'csi', 'event', 'Normal', 'Provisioning', `PersistentVolumeClaim/${c.name}`, `External provisioner is provisioning volume for claim "default/${c.name}"${c.selectedNode ? ` (선택된 노드 ${c.selectedNode}의 토폴로지에 생성)` : ''}`);
    const pv: PV = { name, capacity: c.request, accessModes: c.accessModes, storageClassName: sc.name, phase: 'Available', claim: null, reclaimPolicy: sc.reclaimPolicy, dynamic: true, node: c.selectedNode, data: [] };
    st.pvs.push(pv);
    log(st, 'csi', 'event', 'Normal', 'ProvisioningSucceeded', `PersistentVolumeClaim/${c.name}`, `Successfully provisioned volume ${name}`);
    bind(st, c, pv, '동적 프로비저닝으로 이 PVC 전용 PV가 만들어짐(reclaimPolicy는 StorageClass에서 상속)');
  }
}

function scheduler(st: StorageState) {
  for (const p of st.pods.filter((x) => x.status === 'Pending' && !x.node)) {
    const c = st.pvcs.find((x) => x.name === p.pvc); const obj = `Pod/${p.name}`;
    const fail = (k: string, msg: string) => { if (once(p.notes, k)) log(st, 'scheduler', 'event', 'Warning', 'FailedScheduling', obj, `0/${st.nodes.length} nodes are available: ${msg}.`); };
    if (!c) { fail('nopvc', `persistentvolumeclaim "${p.pvc}" not found`); continue; }
    if (c.deleting) { fail('del', `persistentvolumeclaim "${p.pvc}" is being deleted`); continue; }
    const sc = st.scs.find((s) => s.name === c.storageClassName);
    const want = p.notes.find((n) => n.startsWith('want:'))?.slice(5);
    const least = () => want ?? [...st.nodes].sort((a, b) => st.pods.filter((x) => x.node === a.name).length - st.pods.filter((x) => x.node === b.name).length || a.name.localeCompare(b.name))[0].name;
    if (c.phase === 'Pending') {
      if (sc?.bindingMode === 'WaitForFirstConsumer') {
        if (!c.selectedNode) { c.selectedNode = least(); log(st, 'scheduler', 'step', 'Normal', 'SelectedNode', `PersistentVolumeClaim/${c.name}`, `Pod가 갈 노드를 먼저 고르고 PVC에 volume.kubernetes.io/selected-node=${c.selectedNode} 표시 → 그 노드에서 쓸 수 있는 볼륨을 만들도록 요청`, c.selectedNode); }
        continue; // pod is bound to the node only after its volume exists (PreBind)
      }
      fail('unbound', 'pod has unbound immediate PersistentVolumeClaims'); continue;
    }
    const pv = st.pvs.find((v) => v.name === c.volume);
    const node = pv?.node ?? least();
    p.node = node; p.status = 'ContainerCreating'; p.since = st.t;
    log(st, 'scheduler', 'event', 'Normal', 'Scheduled', obj, `Successfully assigned default/${p.name} to ${node}${pv?.node ? ` (PV nodeAffinity가 ${pv.node}로 제한)` : ''}`, node);
  }
}

function kubelet(st: StorageState) {
  for (const p of [...st.pods]) {
    const obj = `Pod/${p.name}`;
    if (p.status === 'Terminating') { if (st.t - p.since >= 1) { st.pods = st.pods.filter((x) => x !== p); log(st, 'kubelet', 'step', 'Normal', 'Unmount', obj, '컨테이너 종료 → 볼륨 unmount/detach. PV의 데이터는 그대로 남음', p.node ?? undefined); } continue; }
    if (p.status !== 'ContainerCreating' || st.t - p.since < 1) continue;
    const c = st.pvcs.find((x) => x.name === p.pvc)!; const pv = st.pvs.find((v) => v.name === c.volume)!;
    // RWO = one NODE at a time (pods on the same node may share it); RWOP = one POD in the whole cluster.
    // shortcut: RWOP is really rejected by the scheduler before binding; here it is detected at start with the scheduler's message.
    const rwop = pv.accessModes.includes('ReadWriteOncePod');
    const other = st.pods.find((x) => x !== p && x.status !== 'Pending' && x.pvc === p.pvc && x.node && (rwop || x.node !== p.node));
    if (other && pv.accessModes.every((m) => m === 'ReadWriteOnce' || m === 'ReadWriteOncePod')) {
      if (once(p.notes, 'multi')) rwop
        ? log(st, 'scheduler', 'event', 'Warning', 'FailedScheduling', obj, `0/${st.nodes.length} nodes are available: ${st.nodes.length} node has pod using PersistentVolumeClaim with the same name and ReadWriteOncePod access mode.`, p.node!)
        : log(st, 'csi', 'event', 'Warning', 'FailedAttachVolume', obj, `Multi-Attach error for volume "${pv.name}" Volume is already used by pod(s) ${other.name}`, p.node!);
      continue;
    }
    log(st, 'csi', 'event', 'Normal', 'SuccessfulAttachVolume', obj, `AttachVolume.Attach succeeded for volume "${pv.name}"`, p.node!);
    log(st, 'kubelet', 'event', 'Normal', 'Started', obj, `볼륨을 /data에 마운트하고 컨테이너 시작 (기존 데이터 ${pv.data.length}줄)`, p.node!);
    p.status = 'Running'; p.since = st.t;
  }
}

function protectionAndReclaim(st: StorageState) {
  for (const c of st.pvcs.filter((x) => x.deleting)) {
    const users = st.pods.filter((p) => p.pvc === c.name);
    if (users.length) { if (once(c.notes, 'protect')) log(st, 'controller-manager', 'step', 'Normal', 'PVCProtection', `PersistentVolumeClaim/${c.name}`, `finalizer kubernetes.io/pvc-protection: ${users.map((u) => u.name).join(', ')}가 사용 중이라 삭제가 보류됨(Terminating)`); continue; }
    st.pvcs = st.pvcs.filter((x) => x !== c);
    log(st, 'controller-manager', 'step', 'Normal', 'Deleted', `PersistentVolumeClaim/${c.name}`, 'PVC 삭제 완료');
  }
  for (const pv of st.pvs.filter((v) => v.phase === 'Bound' && !st.pvcs.some((c) => c.name === v.claim))) {
    pv.phase = 'Released';
    if (pv.reclaimPolicy === 'Delete') {
      st.pvs = st.pvs.filter((v) => v !== pv);
      log(st, 'csi', 'step', 'Normal', 'VolumeDeleted', `PersistentVolume/${pv.name}`, `reclaimPolicy: Delete → PV와 실제 디스크 삭제 (데이터 ${pv.data.length}줄 소멸)`);
    } else log(st, 'controller-manager', 'event', 'Normal', 'Released', `PersistentVolume/${pv.name}`, `reclaimPolicy: Retain → PV는 Released로 남고 데이터 보존. claimRef가 남아 있어 새 PVC에 자동으로 바인딩되지 않음 — 관리자가 확인 후 정리`);
  }
}

export const pvcOf = (st: StorageState, name: string) => st.pvcs.find((c) => c.name === name);
export const pvOf = (st: StorageState, pvc: string) => { const c = pvcOf(st, pvc); return c?.volume ? st.pvs.find((v) => v.name === c.volume) : undefined; };
