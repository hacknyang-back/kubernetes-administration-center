// SAMPLE cluster (CP 1 + Worker 3) with deliberately broken workloads.
// Used by unit tests and by the fake API server (`npm run sample`). Never mixed with a real cluster:
// the UI shows a "샘플 데이터" banner whenever KAC runs against this fixture.
let uidN = 0;
const T0 = '2026-12-06T07:00:00Z';
const ago = (min: number) => new Date(Date.parse('2026-12-06T08:00:00Z') - min * 60_000).toISOString();
const meta = (name: string, namespace?: string, labels: Record<string, string> = {}, extra: any = {}) =>
  ({ name, ...(namespace ? { namespace } : {}), uid: `uid-${++uidN}`, resourceVersion: String(1000 + uidN), creationTimestamp: T0, labels, ...extra });
const own = (o: any, kind: string, apiVersion = 'apps/v1') => [{ apiVersion, kind, name: o.metadata.name, uid: o.metadata.uid, controller: true, blockOwnerDeletion: true }];
const cond = (type: string, status: string, extra: any = {}) => ({ type, status, lastTransitionTime: T0, ...extra });

function node(name: string, ip: string, cidr: string, cp = false, extra: any = {}) {
  return {
    apiVersion: 'v1', kind: 'Node',
    metadata: meta(name, undefined, { 'kubernetes.io/hostname': name, 'kubernetes.io/os': 'linux', ...(cp ? { 'node-role.kubernetes.io/control-plane': '' } : {}) }),
    spec: { podCIDR: cidr, podCIDRs: [cidr], ...(cp ? { taints: [{ key: 'node-role.kubernetes.io/control-plane', effect: 'NoSchedule' }] } : {}), ...extra.spec },
    status: {
      addresses: [{ type: 'InternalIP', address: ip }, { type: 'Hostname', address: name }],
      allocatable: { cpu: cp ? '2' : '4', memory: cp ? '3900Mi' : '7800Mi', pods: '110', 'ephemeral-storage': '36Gi' },
      capacity: { cpu: cp ? '2' : '4', memory: cp ? '4000Mi' : '8000Mi', pods: '110', 'ephemeral-storage': '40Gi' },
      conditions: [cond('MemoryPressure', 'False'), cond('DiskPressure', 'False'), cond('PIDPressure', 'False'), cond('Ready', 'True', { reason: 'KubeletReady', message: 'kubelet is posting ready status', lastHeartbeatTime: ago(0) }), ...(extra.conditions ?? [])],
      nodeInfo: { kubeletVersion: 'v1.36.7', containerRuntimeVersion: 'containerd://2.2.1', osImage: 'Ubuntu 24.04.3 LTS', kernelVersion: '6.8.0-90-generic', architecture: 'amd64', operatingSystem: 'linux' },
    },
  };
}

function pod(name: string, ns: string, nodeName: string | null, ip: string | null, labels: Record<string, string>, spec: any, status: any = {}, owner?: any[]) {
  return {
    apiVersion: 'v1', kind: 'Pod', metadata: { ...meta(name, ns, labels), ...(owner ? { ownerReferences: owner } : {}) },
    spec: { serviceAccountName: 'default', ...(nodeName ? { nodeName } : {}), ...spec },
    status: { phase: 'Running', ...(ip ? { podIP: ip, podIPs: [{ ip }], hostIP: '' } : {}), startTime: T0, ...status },
  };
}
const running = (names: string[], ready = true) => ({
  conditions: [cond('PodScheduled', 'True'), cond('Initialized', 'True'), cond('ContainersReady', ready ? 'True' : 'False'), cond('Ready', ready ? 'True' : 'False')],
  containerStatuses: names.map((n) => ({ name: n, ready, started: true, restartCount: 0, image: '', imageID: '', state: { running: { startedAt: T0 } } })),
});

export function sampleCluster() {
  uidN = 0;
  const cp = node('cp-1', '192.168.56.10', '10.244.0.0/24', true);
  const w = [node('worker-1', '192.168.56.11', '10.244.1.0/24'), node('worker-2', '192.168.56.12', '10.244.2.0/24'), node('worker-3', '192.168.56.13', '10.244.3.0/24')];
  const nodes = [cp, ...w];
  const ns = (name: string, labels: Record<string, string> = {}) => ({ apiVersion: 'v1', kind: 'Namespace', metadata: meta(name, undefined, { 'kubernetes.io/metadata.name': name, ...labels }), status: { phase: 'Active' } });
  const namespaces = [ns('default'), ns('kube-system'), ns('kube-node-lease'), ns('kube-public'), ns('kac-demo', { 'pod-security.kubernetes.io/enforce': 'baseline', 'pod-security.kubernetes.io/warn': 'restricted' })];

  // ── kube-system
  const ds = (name: string, labels: Record<string, string>, extraSpec: any = {}) => ({ apiVersion: 'apps/v1', kind: 'DaemonSet', metadata: meta(name, 'kube-system', labels), spec: { selector: { matchLabels: labels }, template: { metadata: { labels }, spec: { hostNetwork: true, tolerations: [{ operator: 'Exists' }], containers: [{ name, image: `registry.example/${name}:v1` }], ...extraSpec } } }, status: { desiredNumberScheduled: 4, currentNumberScheduled: 4, numberReady: 4, numberAvailable: 4 } });
  const calico = ds('calico-node', { 'k8s-app': 'calico-node' });
  const kproxy = ds('kube-proxy', { 'k8s-app': 'kube-proxy' });
  const monitor = { ...ds('node-monitor', { app: 'node-monitor' }), metadata: meta('node-monitor', 'kac-demo', { app: 'node-monitor' }) };
  monitor.spec.template.spec = { containers: [{ name: 'agent', image: 'busybox:1.37' }] } as any; // no tolerations → not on cp-1
  monitor.status = { desiredNumberScheduled: 3, currentNumberScheduled: 3, numberReady: 3, numberAvailable: 3 };
  const coredns = { apiVersion: 'apps/v1', kind: 'Deployment', metadata: meta('coredns', 'kube-system', { 'k8s-app': 'kube-dns' }), spec: { replicas: 2, selector: { matchLabels: { 'k8s-app': 'kube-dns' } }, template: { metadata: { labels: { 'k8s-app': 'kube-dns' } }, spec: { containers: [{ name: 'coredns', image: 'registry.k8s.io/coredns/coredns:v1.12.1' }] } } }, status: { replicas: 2, readyReplicas: 2, availableReplicas: 2, updatedReplicas: 2 } };
  const configmaps: any[] = [
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: meta('kube-proxy', 'kube-system'), data: { 'config.conf': 'apiVersion: kubeproxy.config.k8s.io/v1alpha1\nkind: KubeProxyConfiguration\nmode: "nftables"\n' } },
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: meta('coredns', 'kube-system'), data: { Corefile: '.:53 {\n    errors\n    health\n    ready\n    kubernetes cluster.local in-addr.arpa ip6.arpa {\n       pods insecure\n       fallthrough in-addr.arpa ip6.arpa\n    }\n    forward . /etc/resolv.conf\n    cache 30\n}\n' } },
    { apiVersion: 'v1', kind: 'ConfigMap', metadata: meta('web-config', 'kac-demo'), data: { 'nginx.conf': 'server { listen 80; }' } },
  ];
  const staticPod = (c: string) => pod(`${c}-cp-1`, 'kube-system', 'cp-1', '192.168.56.10', { component: c, tier: 'control-plane' }, { hostNetwork: true, containers: [{ name: c, image: `registry.k8s.io/${c}:v1.36.7` }] }, running([c]));
  const cpPods = ['kube-apiserver', 'kube-controller-manager', 'kube-scheduler', 'etcd'].map((c) => { const p = staticPod(c); (p.metadata as any).annotations = { 'kubernetes.io/config.mirror': 'abc', 'kubernetes.io/config.source': 'file' }; (p.metadata as any).ownerReferences = [{ apiVersion: 'v1', kind: 'Node', name: 'cp-1', uid: cp.metadata.uid, controller: true }]; return p; });
  const dsPods = nodes.flatMap((n, i) => [
    pod(`calico-node-${i}`, 'kube-system', n.metadata.name, n.status.addresses[0].address, { 'k8s-app': 'calico-node' }, { hostNetwork: true, containers: [{ name: 'calico-node', image: 'calico/node:v3.30' }] }, running(['calico-node']), own(calico, 'DaemonSet')),
    pod(`kube-proxy-${i}`, 'kube-system', n.metadata.name, n.status.addresses[0].address, { 'k8s-app': 'kube-proxy' }, { hostNetwork: true, containers: [{ name: 'kube-proxy', image: 'registry.k8s.io/kube-proxy:v1.36.7' }] }, running(['kube-proxy']), own(kproxy, 'DaemonSet')),
  ]);
  const monPods = w.map((n, i) => pod(`node-monitor-${i}`, 'kac-demo', n.metadata.name, `10.244.${i + 1}.40`, { app: 'node-monitor' }, { containers: [{ name: 'agent', image: 'busybox:1.37' }], volumes: [{ name: 'scratch', emptyDir: {} }] }, running(['agent']), own(monitor, 'DaemonSet')));
  const corednsRs = { apiVersion: 'apps/v1', kind: 'ReplicaSet', metadata: { ...meta('coredns-7db6d8ff4d', 'kube-system', { 'k8s-app': 'kube-dns', 'pod-template-hash': '7db6d8ff4d' }, { annotations: { 'deployment.kubernetes.io/revision': '1' } }), ownerReferences: own(coredns, 'Deployment') }, spec: { replicas: 2, selector: coredns.spec.selector, template: coredns.spec.template }, status: { replicas: 2, readyReplicas: 2 } };
  const dnsPods = [0, 1].map((i) => pod(`coredns-7db6d8ff4d-${['x2k9p', 'q8m4n'][i]}`, 'kube-system', 'cp-1', `10.244.0.${2 + i}`, { 'k8s-app': 'kube-dns', 'pod-template-hash': '7db6d8ff4d' }, { tolerations: [{ key: 'node-role.kubernetes.io/control-plane', effect: 'NoSchedule' }], containers: [{ name: 'coredns', image: 'registry.k8s.io/coredns/coredns:v1.12.1', ports: [{ name: 'dns', containerPort: 53, protocol: 'UDP' }] }] }, running(['coredns']), own(corednsRs, 'ReplicaSet')));
  const kubeDns = { apiVersion: 'v1', kind: 'Service', metadata: meta('kube-dns', 'kube-system', { 'k8s-app': 'kube-dns' }), spec: { type: 'ClusterIP', clusterIP: '10.96.0.10', clusterIPs: ['10.96.0.10'], ipFamilies: ['IPv4'], ipFamilyPolicy: 'SingleStack', selector: { 'k8s-app': 'kube-dns' }, ports: [{ name: 'dns', port: 53, protocol: 'UDP', targetPort: 53 }, { name: 'dns-tcp', port: 53, protocol: 'TCP', targetPort: 53 }] } };
  const lease = (name: string, ns: string, holder: string) => ({ apiVersion: 'coordination.k8s.io/v1', kind: 'Lease', metadata: meta(name, ns), spec: { holderIdentity: holder, renewTime: ago(0), leaseDurationSeconds: 40 } });
  const leases = [lease('kube-controller-manager', 'kube-system', 'cp-1_abc'), lease('kube-scheduler', 'kube-system', 'cp-1_def'), ...nodes.map((n) => lease(n.metadata.name, 'kube-node-lease', n.metadata.name))];

  // ── kac-demo: healthy web (Deployment rev 2 + old rev 1), NodePort Service, EndpointSlice, PDB
  const D = 'kac-demo';
  const dep = (name: string, image: string, replicas: number, status: any, extra: any = {}) => ({ apiVersion: 'apps/v1', kind: 'Deployment', metadata: meta(name, D, { app: name }, { annotations: { 'deployment.kubernetes.io/revision': extra.rev ?? '1' } }), spec: { replicas, revisionHistoryLimit: 10, progressDeadlineSeconds: 600, selector: { matchLabels: { app: name } }, template: { metadata: { labels: { app: name } }, spec: { containers: [{ name, image, ...(extra.container ?? {}) }], ...(extra.podSpec ?? {}) } } }, status });
  const okDepStatus = (n: number) => ({ replicas: n, readyReplicas: n, availableReplicas: n, updatedReplicas: n, conditions: [cond('Available', 'True', { reason: 'MinimumReplicasAvailable' }), cond('Progressing', 'True', { reason: 'NewReplicaSetAvailable' })] });
  const web = dep('web', 'nginx:1.27', 3, okDepStatus(3), { rev: '2', container: { ports: [{ name: 'http', containerPort: 80 }], readinessProbe: { httpGet: { path: '/', port: 80 } }, resources: { requests: { cpu: '100m', memory: '64Mi' }, limits: { memory: '128Mi' } } }, podSpec: { volumes: [{ name: 'conf', configMap: { name: 'web-config' } }] } });
  const rs = (d: any, hash: string, rev: string, replicas: number, image: string) => {
    const tmpl = structuredClone(d.spec.template); tmpl.metadata.labels['pod-template-hash'] = hash; tmpl.spec.containers[0].image = image;
    return { apiVersion: 'apps/v1', kind: 'ReplicaSet', metadata: { ...meta(`${d.metadata.name}-${hash}`, D, { ...d.spec.selector.matchLabels, 'pod-template-hash': hash }, { annotations: { 'deployment.kubernetes.io/revision': rev } }), ownerReferences: own(d, 'Deployment') }, spec: { replicas, selector: { matchLabels: { ...d.spec.selector.matchLabels, 'pod-template-hash': hash } }, template: tmpl }, status: { replicas, readyReplicas: replicas, availableReplicas: replicas } };
  };
  const webRs2 = rs(web, '6d4cf56db6', '2', 3, 'nginx:1.27'), webRs1 = rs(web, '5b7f9c8d44', '1', 0, 'nginx:1.26');
  const webPods = ['k7x2p', 'm9q4r', 'z3t8w'].map((s, i) => pod(`web-6d4cf56db6-${s}`, D, `worker-${i + 1}`, `10.244.${i + 1}.10`, { app: 'web', 'pod-template-hash': '6d4cf56db6' }, structuredClone(webRs2.spec.template.spec), running(['web']), own(webRs2, 'ReplicaSet')));
  const webSvc = { apiVersion: 'v1', kind: 'Service', metadata: meta('web', D, { app: 'web' }), spec: { type: 'NodePort', clusterIP: '10.96.12.34', clusterIPs: ['10.96.12.34'], ipFamilies: ['IPv4'], ipFamilyPolicy: 'SingleStack', selector: { app: 'web' }, ports: [{ name: 'http', port: 80, targetPort: 'http', nodePort: 30080, protocol: 'TCP' }] } };
  const slice = (svc: string, eps: any[], ports: any[]) => ({ apiVersion: 'discovery.k8s.io/v1', kind: 'EndpointSlice', metadata: meta(`${svc}-8x2kq`, D, { 'kubernetes.io/service-name': svc, 'endpointslice.kubernetes.io/managed-by': 'endpointslice-controller.k8s.io' }), addressType: 'IPv4', endpoints: eps, ports });
  const ep = (p: any, ready = true) => ({ addresses: [p.status.podIP], conditions: { ready, serving: ready, terminating: false }, nodeName: p.spec.nodeName, targetRef: { kind: 'Pod', name: p.metadata.name, namespace: D, uid: p.metadata.uid } });
  const dnsSlice = { ...slice('kube-dns', dnsPods.map((p) => ({ ...ep(p), targetRef: { kind: 'Pod', name: p.metadata.name, namespace: 'kube-system', uid: p.metadata.uid } })), [{ name: 'dns', port: 53, protocol: 'UDP' }, { name: 'dns-tcp', port: 53, protocol: 'TCP' }]) };
  dnsSlice.metadata = { ...dnsSlice.metadata, name: 'kube-dns-7mq2v', namespace: 'kube-system' };
  const webSlice = slice('web', webPods.map((p) => ep(p)), [{ name: 'http', port: 80, protocol: 'TCP' }]);
  const pdb = { apiVersion: 'policy/v1', kind: 'PodDisruptionBudget', metadata: meta('web-pdb', D), spec: { minAvailable: 2, selector: { matchLabels: { app: 'web' } } }, status: { currentHealthy: 3, desiredHealthy: 2, disruptionsAllowed: 1, expectedPods: 3 } };
  const ingClass = { apiVersion: 'networking.k8s.io/v1', kind: 'IngressClass', metadata: meta('traefik'), spec: { controller: 'traefik.io/ingress-controller' } };
  const ing = { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: meta('web', D), spec: { ingressClassName: 'traefik', rules: [{ host: 'web.kac.local', http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'web', port: { number: 80 } } } }, { path: '/api', pathType: 'Prefix', backend: { service: { name: 'api', port: { number: 8080 } } } }] } }] } };

  // ── broken: image pull
  const api = dep('api', 'ghcr.io/hacknyang/api:does-not-exist', 1, { replicas: 1, updatedReplicas: 1, unavailableReplicas: 1, conditions: [cond('Available', 'False', { reason: 'MinimumReplicasUnavailable' }), cond('Progressing', 'False', { reason: 'ProgressDeadlineExceeded', message: 'ReplicaSet "api-7c9d8b6f5" has timed out progressing.', lastUpdateTime: ago(20) })] });
  const apiRs = rs(api, '7c9d8b6f5', '1', 1, api.spec.template.spec.containers[0].image); apiRs.status = { replicas: 1, readyReplicas: 0, availableReplicas: 0 } as any;
  const apiPod = pod('api-7c9d8b6f5-h2j4k', D, 'worker-2', '10.244.2.21', { app: 'api', 'pod-template-hash': '7c9d8b6f5' }, structuredClone(apiRs.spec.template.spec), { phase: 'Pending', conditions: [cond('PodScheduled', 'True'), cond('Initialized', 'True'), cond('ContainersReady', 'False'), cond('Ready', 'False')], containerStatuses: [{ name: 'api', ready: false, started: false, restartCount: 0, image: api.spec.template.spec.containers[0].image, imageID: '', state: { waiting: { reason: 'ImagePullBackOff', message: 'Back-off pulling image "ghcr.io/hacknyang/api:does-not-exist"' } } }] }, own(apiRs, 'ReplicaSet'));
  const apiSvc = { apiVersion: 'v1', kind: 'Service', metadata: meta('api', D, { app: 'api' }), spec: { type: 'ClusterIP', clusterIP: '10.96.40.2', clusterIPs: ['10.96.40.2'], ipFamilies: ['IPv4'], selector: { app: 'api' }, ports: [{ port: 8080, targetPort: 8080, protocol: 'TCP' }] } };
  const apiSlice = slice('api', [ep(apiPod, false)], [{ port: 8080, protocol: 'TCP' }]);

  // ── broken: crashloop + OOM + pending + missing configmap + selector mismatch + netpol deny-all
  const worker = dep('worker', 'busybox:1.37', 1, { replicas: 1, unavailableReplicas: 1, conditions: [cond('Available', 'False'), cond('Progressing', 'True', { reason: 'ReplicaSetUpdated' })] }, { container: { command: ['sh', '-c', 'echo starting; exit 1'] } });
  const workerRs = rs(worker, '9f8e7d6c5', '1', 1, 'busybox:1.37'); workerRs.status = { replicas: 1, readyReplicas: 0 } as any;
  const crash = pod('worker-9f8e7d6c5-p5l6m', D, 'worker-1', '10.244.1.31', { app: 'worker', 'pod-template-hash': '9f8e7d6c5' }, structuredClone(workerRs.spec.template.spec), { conditions: [cond('PodScheduled', 'True'), cond('Initialized', 'True'), cond('ContainersReady', 'False'), cond('Ready', 'False')], containerStatuses: [{ name: 'worker', ready: false, started: false, restartCount: 7, image: 'busybox:1.37', imageID: '', state: { waiting: { reason: 'CrashLoopBackOff', message: 'back-off 5m0s restarting failed container=worker' } }, lastState: { terminated: { reason: 'Error', exitCode: 1, finishedAt: ago(2) } } }] }, own(workerRs, 'ReplicaSet'));
  const oom = pod('mem-hog', D, 'worker-3', '10.244.3.12', { app: 'mem-hog' }, { containers: [{ name: 'hog', image: 'polinux/stress:1.0.4', resources: { limits: { memory: '64Mi' }, requests: { memory: '32Mi' } } }] }, { conditions: [cond('Ready', 'False')], containerStatuses: [{ name: 'hog', ready: false, restartCount: 4, image: 'polinux/stress:1.0.4', imageID: '', state: { waiting: { reason: 'CrashLoopBackOff' } }, lastState: { terminated: { reason: 'OOMKilled', exitCode: 137, finishedAt: ago(1) } } }] });
  const pending = pod('big-request', D, null, null, { app: 'big' }, { containers: [{ name: 'big', image: 'nginx:1.27', resources: { requests: { cpu: '500m', memory: '64Gi' } } }] }, { phase: 'Pending', conditions: [cond('PodScheduled', 'False', { reason: 'Unschedulable', message: '0/4 nodes are available: 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 3 Insufficient memory. preemption: 0/4 nodes are available: 1 Preemption is not helpful for scheduling, 3 No preemption victims found for incoming pod.' })] });
  const cfg = pod('config-missing', D, 'worker-2', '10.244.2.30', { app: 'cfg' }, { containers: [{ name: 'app', image: 'nginx:1.27', envFrom: [{ configMapRef: { name: 'app-config' } }] }] }, { phase: 'Pending', conditions: [cond('PodScheduled', 'True'), cond('Ready', 'False')], containerStatuses: [{ name: 'app', ready: false, restartCount: 0, image: 'nginx:1.27', imageID: '', state: { waiting: { reason: 'CreateContainerConfigError', message: 'configmap "app-config" not found' } } }] });
  const orphanSvc = { apiVersion: 'v1', kind: 'Service', metadata: meta('backend', D), spec: { type: 'ClusterIP', clusterIP: '10.96.50.7', clusterIPs: ['10.96.50.7'], ipFamilies: ['IPv4'], selector: { app: 'backend' }, ports: [{ port: 80, targetPort: 8080, protocol: 'TCP' }] } };
  const orphanSlice = slice('backend', [], [{ port: 8080, protocol: 'TCP' }]);
  const locked = pod('locked', D, 'worker-3', '10.244.3.50', { app: 'locked' }, { containers: [{ name: 'app', image: 'nginx:1.27' }] }, running(['app']));
  const denyAll = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: meta('deny-all-locked', D), spec: { podSelector: { matchLabels: { app: 'locked' } }, policyTypes: ['Ingress', 'Egress'] } };
  const allowWeb = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: meta('web-allow-ingress', D), spec: { podSelector: { matchLabels: { app: 'web' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': D } } }], ports: [{ port: 'http', protocol: 'TCP' }] }] } };

  // ── storage: StatefulSet + bound PVC, missing SC PVC, WFFC PVC
  const sc = { apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass', metadata: meta('local-path', undefined, {}, { annotations: { 'storageclass.kubernetes.io/is-default-class': 'true' } }), provisioner: 'rancher.io/local-path', reclaimPolicy: 'Delete', volumeBindingMode: 'WaitForFirstConsumer', allowVolumeExpansion: false };
  const dbSvc = { apiVersion: 'v1', kind: 'Service', metadata: meta('db', D, { app: 'db' }), spec: { type: 'ClusterIP', clusterIP: 'None', clusterIPs: ['None'], ipFamilies: ['IPv4'], selector: { app: 'db' }, ports: [{ port: 5432, targetPort: 5432, protocol: 'TCP' }] } };
  const sts = { apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: meta('db', D, { app: 'db' }), spec: { replicas: 1, serviceName: 'db', selector: { matchLabels: { app: 'db' } }, template: { metadata: { labels: { app: 'db' } }, spec: { containers: [{ name: 'db', image: 'postgres:17', ports: [{ containerPort: 5432 }] }] } }, volumeClaimTemplates: [{ metadata: { name: 'data' }, spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } } } }] }, status: { replicas: 1, readyReplicas: 1, availableReplicas: 1 } };
  const dbPod = pod('db-0', D, 'worker-1', '10.244.1.55', { app: 'db', 'statefulset.kubernetes.io/pod-name': 'db-0' }, { hostname: 'db-0', subdomain: 'db', containers: structuredClone(sts.spec.template.spec.containers), volumes: [{ name: 'data', persistentVolumeClaim: { claimName: 'data-db-0' } }] }, running(['db']), own(sts, 'StatefulSet'));
  const dbSlice = slice('db', [{ ...ep(dbPod), hostname: 'db-0' }], [{ port: 5432, protocol: 'TCP' }]);
  const pv = { apiVersion: 'v1', kind: 'PersistentVolume', metadata: meta('pvc-3f1e2d'), spec: { capacity: { storage: '1Gi' }, accessModes: ['ReadWriteOnce'], storageClassName: 'local-path', persistentVolumeReclaimPolicy: 'Delete', claimRef: { namespace: D, name: 'data-db-0' }, hostPath: { path: '/opt/local-path-provisioner/pvc-3f1e2d' } }, status: { phase: 'Bound' } };
  const pvc = (name: string, scName: string | undefined, phase: string, extra: any = {}) => ({ apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: meta(name, D), spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } }, ...(scName ? { storageClassName: scName } : {}), ...extra }, status: { phase } });
  const pvcs = [pvc('data-db-0', 'local-path', 'Bound', { volumeName: 'pvc-3f1e2d' }), pvc('fast-data', 'fast-ssd', 'Pending'), pvc('later-data', 'local-path', 'Pending')];

  const serviceaccounts = ['default', 'kube-system', 'kac-demo'].map((n) => ({ apiVersion: 'v1', kind: 'ServiceAccount', metadata: meta('default', n) }));
  const R = 'rbac.authorization.k8s.io/v1';
  const rbacObjs = {
    roles: [{ apiVersion: R, kind: 'Role', metadata: meta('pod-reader', D), rules: [{ apiGroups: [''], resources: ['pods', 'pods/log'], verbs: ['get', 'list', 'watch'] }] }],
    clusterroles: [{ apiVersion: R, kind: 'ClusterRole', metadata: meta('view'), rules: [{ apiGroups: [''], resources: ['pods', 'services', 'configmaps'], verbs: ['get', 'list', 'watch'] }] }, { apiVersion: R, kind: 'ClusterRole', metadata: meta('system:node-proxier'), rules: [{ apiGroups: [''], resources: ['endpoints', 'services'], verbs: ['list', 'watch'] }] }],
    rolebindings: [{ apiVersion: R, kind: 'RoleBinding', metadata: meta('ci-pod-reader', D), subjects: [{ kind: 'ServiceAccount', name: 'default', namespace: D }], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'pod-reader' } },
      { apiVersion: R, kind: 'RoleBinding', metadata: meta('team-view', D), subjects: [{ kind: 'Group', name: 'dev-team', apiGroup: 'rbac.authorization.k8s.io' }], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'view' } },
      { apiVersion: R, kind: 'RoleBinding', metadata: meta('stale-binding', D), subjects: [{ kind: 'User', name: 'old-intern' }], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'deleted-role' } }],
    clusterrolebindings: [{ apiVersion: R, kind: 'ClusterRoleBinding', metadata: meta('system:node-proxier'), subjects: [{ kind: 'User', name: 'system:kube-proxy' }], roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'system:node-proxier' } }],
  };
  const secrets = [{ apiVersion: 'v1', kind: 'Secret', metadata: meta('db-credentials', D), type: 'Opaque', data: { username: Buffer.from('app').toString('base64'), password: Buffer.from('s3cr3t-sample').toString('base64') } }];

  const ev = (o: any, type: string, reason: string, note: string, min: number, count = 1, controller = 'kubelet') => ({ apiVersion: 'events.k8s.io/v1', kind: 'Event', metadata: meta(`${o.metadata.name}.${reason.toLowerCase()}${++uidN}`, o.metadata.namespace), eventTime: ago(min), reportingController: controller, regarding: { kind: o.kind, name: o.metadata.name, namespace: o.metadata.namespace, uid: o.metadata.uid }, type, reason, note, deprecatedCount: count, deprecatedLastTimestamp: ago(min) });
  const events = [
    ev(web, 'Normal', 'ScalingReplicaSet', 'Scaled up replica set web-6d4cf56db6 from 0 to 3', 50, 1, 'deployment-controller'),
    ev(webPods[0], 'Normal', 'Scheduled', 'Successfully assigned kac-demo/web-6d4cf56db6-k7x2p to worker-1', 50, 1, 'default-scheduler'),
    ev(webPods[0], 'Normal', 'Pulled', 'Container image "nginx:1.27" already present on machine', 50),
    ev(webPods[0], 'Normal', 'Started', 'Started container web', 49),
    ev(apiPod, 'Normal', 'Scheduled', 'Successfully assigned kac-demo/api-7c9d8b6f5-h2j4k to worker-2', 35, 1, 'default-scheduler'),
    ev(apiPod, 'Warning', 'Failed', 'Failed to pull image "ghcr.io/hacknyang/api:does-not-exist": rpc error: code = NotFound desc = failed to pull and unpack image: manifest unknown', 3, 9),
    ev(apiPod, 'Normal', 'BackOff', 'Back-off pulling image "ghcr.io/hacknyang/api:does-not-exist"', 1, 30),
    ev(crash, 'Warning', 'BackOff', 'Back-off restarting failed container worker in pod worker-9f8e7d6c5-p5l6m', 1, 25),
    ev(pending, 'Warning', 'FailedScheduling', pending.status.conditions[0].message, 2, 12, 'default-scheduler'),
    ev(cfg, 'Warning', 'Failed', 'Error: configmap "app-config" not found', 2, 10),
    ev(pvcs[1], 'Normal', 'FailedBinding', 'no persistent volumes available for this claim and no storage class is set', 4, 20, 'persistentvolume-controller'),
    ev(pvcs[2], 'Normal', 'WaitForFirstConsumer', 'waiting for first consumer to be created before binding', 5, 15, 'persistentvolume-controller'),
  ];

  return {
    version: { major: '1', minor: '36', gitVersion: 'v1.36.7', platform: 'linux/amd64' },
    readyz: '[+]ping ok\n[+]log ok\n[+]etcd ok\n[+]etcd-readiness ok\n[+]informer-sync ok\n[+]poststarthook/start-apiserver-admission-initializer ok\n[+]shutdown ok\nreadyz check passed',
    objects: {
      nodes, namespaces, pods: [...cpPods, ...dsPods, ...dnsPods, ...webPods, ...monPods, apiPod, crash, oom, pending, cfg, locked, dbPod],
      deployments: [coredns, web, api, worker], replicasets: [corednsRs, webRs2, webRs1, apiRs, workerRs], statefulsets: [sts], daemonsets: [calico, kproxy, monitor],
      jobs: [], cronjobs: [], services: [kubeDns, webSvc, apiSvc, orphanSvc, dbSvc], endpointslices: [dnsSlice, webSlice, apiSlice, orphanSlice, dbSlice],
      ingresses: [ing], ingressclasses: [ingClass], networkpolicies: [denyAll, allowWeb], persistentvolumeclaims: pvcs, persistentvolumes: [pv], storageclasses: [sc],
      configmaps, secrets, serviceaccounts, ...rbacObjs, horizontalpodautoscalers: [], poddisruptionbudgets: [pdb],
      leases, events, servicecidrs: [{ apiVersion: 'networking.k8s.io/v1', kind: 'ServiceCIDR', metadata: meta('kubernetes'), spec: { cidrs: ['10.96.0.0/12'] } }],
      resourcequotas: [], limitranges: [], priorityclasses: [], csidrivers: [], volumeattachments: [],
    } as Record<string, any[]>,
  };
}
