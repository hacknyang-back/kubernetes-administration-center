// NetworkPolicy selection & traffic evaluation (spec semantics only — whether the CNI
// actually enforces it is a separate question the UI must state).
// https://kubernetes.io/docs/concepts/services-networking/network-policies/
import { matchSelector } from './selector.ts';

export const policyTypes = (np: any): string[] =>
  np.spec?.policyTypes?.length ? np.spec.policyTypes : ['Ingress', ...(np.spec?.egress ? ['Egress'] : [])];

export function policiesFor(pod: any, policies: any[]) {
  const sel = policies.filter((np) => np.metadata.namespace === pod.metadata.namespace && matchSelector(np.spec?.podSelector, pod.metadata.labels));
  return {
    policies: sel,
    ingressIsolated: sel.some((np) => policyTypes(np).includes('Ingress')),
    egressIsolated: sel.some((np) => policyTypes(np).includes('Egress')),
  };
}

function ipInCidr(ip: string, cidr: string): boolean {
  const [net, bitsS] = cidr.split('/'); const bits = +bitsS;
  if (ip.includes(':') !== net.includes(':')) return false;
  const toBig = (a: string) => a.includes(':') ? v6(a) : a.split('.').reduce((n, o) => (n << 8n) + BigInt(+o), 0n);
  const width = ip.includes(':') ? 128 : 32;
  const shift = BigInt(width - bits);
  return (toBig(ip) >> shift) === (toBig(net) >> shift);
}
function v6(a: string): bigint {
  const [h, t] = a.split('::'); const hs = h ? h.split(':') : []; const ts = t !== undefined && t ? t.split(':') : [];
  const parts = t === undefined ? hs : [...hs, ...Array(8 - hs.length - ts.length).fill('0'), ...ts];
  return parts.reduce((n, p) => (n << 16n) + BigInt(parseInt(p || '0', 16)), 0n);
}

/** Does a NetworkPolicyPeer list match the remote pod? (empty `from`/`to` = all) */
function peerMatches(peers: any[] | undefined, policyNs: string, remote: any, nsLabels: Record<string, Record<string, string>>): boolean {
  if (!peers || peers.length === 0) return true;
  return peers.some((p) => {
    if (p.ipBlock) {
      const ips: string[] = (remote.status?.podIPs ?? []).map((x: any) => x.ip).concat(remote.status?.podIP ? [remote.status.podIP] : []);
      return ips.some((ip) => ipInCidr(ip, p.ipBlock.cidr) && !(p.ipBlock.except ?? []).some((e: string) => ipInCidr(ip, e)));
    }
    const rns = remote.metadata.namespace;
    const nsOk = p.namespaceSelector ? matchSelector(p.namespaceSelector, nsLabels[rns] ?? { 'kubernetes.io/metadata.name': rns }) : rns === policyNs;
    const podOk = p.podSelector ? matchSelector(p.podSelector, remote.metadata.labels) : true;
    return nsOk && podOk;
  });
}

function portMatches(ports: any[] | undefined, port: number | undefined, protocol: string, target: any): boolean {
  if (!ports || ports.length === 0 || port === undefined) return true;
  return ports.some((p) => {
    if ((p.protocol ?? 'TCP') !== protocol) return false;
    if (p.port === undefined) return true;
    let n = p.port;
    if (typeof n === 'string') { // named port → resolve against target pod's container ports
      n = (target.spec?.containers ?? []).flatMap((c: any) => c.ports ?? []).find((cp: any) => cp.name === p.port)?.containerPort;
      if (n === undefined) return false;
    }
    return p.endPort ? port >= n && port <= p.endPort : port === n;
  });
}

export type Verdict = { allowed: boolean; ingress: { isolated: boolean; allowedBy: string[] }; egress: { isolated: boolean; allowedBy: string[] } };

/** Would traffic src→dst:port be allowed by NetworkPolicy spec semantics? */
export function evaluateTraffic(policies: any[], nsLabels: Record<string, Record<string, string>>, src: any, dst: any, port?: number, protocol = 'TCP'): Verdict {
  const ing = policiesFor(dst, policies).policies.filter((np) => policyTypes(np).includes('Ingress'));
  const eg = policiesFor(src, policies).policies.filter((np) => policyTypes(np).includes('Egress'));
  const ingAllowed = ing.filter((np) => (np.spec.ingress ?? []).some((r: any) => peerMatches(r.from, np.metadata.namespace, src, nsLabels) && portMatches(r.ports, port, protocol, dst)));
  const egAllowed = eg.filter((np) => (np.spec.egress ?? []).some((r: any) => peerMatches(r.to, np.metadata.namespace, dst, nsLabels) && portMatches(r.ports, port, protocol, dst)));
  const ingress = { isolated: ing.length > 0, allowedBy: ingAllowed.map((n) => n.metadata.name) };
  const egress = { isolated: eg.length > 0, allowedBy: egAllowed.map((n) => n.metadata.name) };
  return { allowed: (!ingress.isolated || ingAllowed.length > 0) && (!egress.isolated || egAllowed.length > 0), ingress, egress };
}

export { ipInCidr };
