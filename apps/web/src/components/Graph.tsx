// Layered relation graph (SVG, no layout dependency). Columns by kind, rows ordered by
// neighbour barycenter to reduce crossings. observed = solid edge, derived = dashed.
import { useMemo, useState } from 'react';
import { SourceLegend } from './ui.tsx';

export type GNode = { id: string; kind: string; name: string; namespace?: string; health?: string; status?: string; missing?: boolean; info?: string };
export type GEdge = { from: string; to: string; rel: string; source: string; note?: string; health?: string };

const COL: Record<string, number> = {
  Ingress: 0, Gateway: 0, HTTPRoute: 0,
  Service: 1, HorizontalPodAutoscaler: 1, CronJob: 1,
  EndpointSlice: 2, Deployment: 2, StatefulSet: 2, DaemonSet: 2, PodDisruptionBudget: 2, NetworkPolicy: 2,
  ReplicaSet: 3, Job: 3,
  Pod: 4,
  Node: 5, PersistentVolumeClaim: 5, ConfigMap: 5, Secret: 5, ServiceAccount: 5,
  PersistentVolume: 6, RoleBinding: 6, ClusterRoleBinding: 6,
  StorageClass: 7, Role: 7, ClusterRole: 7,
};
const W = 196, H = 46, GX = 70, GY = 14, PAD = 16;
const ICON: Record<string, string> = { ok: '●', warn: '▲', err: '✕', info: 'ℹ', idle: '○' };
const HCOLOR: Record<string, string> = { ok: 'var(--ok)', warn: 'var(--warn)', err: 'var(--err)', info: 'var(--info)', idle: 'var(--idle)' };

export function RelationGraph({ nodes, edges, focus, onOpen, maxNodes = 400 }: { nodes: GNode[]; edges: GEdge[]; focus?: string; onOpen?: (n: GNode) => void; maxNodes?: number }) {
  const [hover, setHover] = useState<string | null>(null);
  const truncated = nodes.length > maxNodes;
  const layout = useMemo(() => {
    const ns = nodes.slice(0, maxNodes); const ids = new Set(ns.map((n) => n.id));
    const es = edges.filter((e) => ids.has(e.from) && ids.has(e.to));
    const cols = new Map<number, GNode[]>();
    for (const n of ns) { const c = COL[n.kind] ?? 8; if (!cols.has(c)) cols.set(c, []); cols.get(c)!.push(n); }
    const order = [...cols.keys()].sort((a, b) => a - b);
    const pos = new Map<string, { x: number; y: number }>();
    order.forEach((c, ci) => cols.get(c)!.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)).forEach((n, i) => pos.set(n.id, { x: PAD + ci * (W + GX), y: PAD + i * (H + GY) })));
    // two barycenter sweeps
    for (let pass = 0; pass < 2; pass++) for (const c of order) {
      const list = cols.get(c)!;
      const bc = (n: GNode) => { const nb = es.filter((e) => e.from === n.id || e.to === n.id).map((e) => pos.get(e.from === n.id ? e.to : e.from)!.y); return nb.length ? nb.reduce((a, b) => a + b, 0) / nb.length : pos.get(n.id)!.y; };
      const sorted = [...list].map((n) => [n, bc(n)] as const).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
      sorted.forEach((n, i) => (pos.get(n.id)!.y = PAD + i * (H + GY)));
    }
    const width = PAD * 2 + order.length * (W + GX) - GX;
    const height = PAD * 2 + Math.max(...order.map((c) => cols.get(c)!.length)) * (H + GY) - GY;
    return { ns, es, pos, width: Math.max(width, 300), height: Math.max(height, 120) };
  }, [nodes, edges, maxNodes]);

  const near = hover ? new Set(layout.es.filter((e) => e.from === hover || e.to === hover).flatMap((e) => [e.from, e.to])) : null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <SourceLegend concept={false} />
        <span className="small muted">노드 {layout.ns.length}{truncated ? ` / ${nodes.length} (상위 ${maxNodes}개만 표시 — 네임스페이스·깊이로 좁히세요)` : ''} · 관계 {layout.es.length}</span>
      </div>
      <div className="graph-wrap" style={{ maxHeight: 640 }}>
        <svg width={layout.width} height={layout.height} role="img" aria-label="리소스 관계도">
          {layout.es.map((e, i) => {
            const a = layout.pos.get(e.from)!, b = layout.pos.get(e.to)!;
            const fwd = a.x <= b.x;
            const x1 = fwd ? a.x + W : a.x, y1 = a.y + H / 2, x2 = fwd ? b.x : b.x + W, y2 = b.y + H / 2;
            const dx = Math.max(30, Math.abs(x2 - x1) / 2) * (fwd ? 1 : -1);
            const hl = hover && (e.from === hover || e.to === hover);
            return (
              <g key={i}>
                <path className={`gedge ${e.source === 'derived' ? 'derived' : ''} ${e.health && e.health !== 'ok' ? 'h-' + e.health : ''} ${hl ? 'hl' : ''}`} d={`M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`} opacity={near && !hl ? 0.25 : 1}>
                  <title>{`${e.rel}${e.note ? ` (${e.note})` : ''} — ${e.source === 'derived' ? '파생값' : '관찰값'}`}</title>
                </path>
                {hl && <text className="glabel" x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 4} textAnchor="middle">{e.rel}{e.note ? ` · ${e.note}` : ''}</text>}
              </g>
            );
          })}
          {layout.ns.map((n) => {
            const p = layout.pos.get(n.id)!;
            const label = n.name.length > 25 ? n.name.slice(0, 24) + '…' : n.name;
            return (
              <g key={n.id} className={`gnode ${n.id === focus ? 'focus' : ''} ${n.missing ? 'missing' : ''}`} transform={`translate(${p.x},${p.y})`} opacity={near && !near.has(n.id) ? 0.35 : 1}
                onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} onClick={() => !n.missing && onOpen?.(n)} tabIndex={0} onKeyDown={(ev) => ev.key === 'Enter' && !n.missing && onOpen?.(n)} role="button" aria-label={`${n.kind} ${n.name} ${n.status ?? ''}`}>
                <rect width={W} height={H} rx={8} />
                <text className="k" x={10} y={16}>{n.kind}</text>
                <text x={10} y={34} fontWeight={600}>{label}</text>
                {(n.health || n.missing) && <text x={W - 10} y={16} textAnchor="end" fontSize={11} style={{ fill: HCOLOR[n.health ?? 'err'] }}>{ICON[n.health ?? 'err']} {(n.status ?? '').slice(0, 16)}</text>}
                <title>{`${n.kind} ${n.namespace ? n.namespace + '/' : ''}${n.name}\n상태: ${n.status ?? '—'}${n.info ? `\n${n.info}` : ''}${n.missing ? '\n참조되었지만 존재하지 않음' : ''}`}</title>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
