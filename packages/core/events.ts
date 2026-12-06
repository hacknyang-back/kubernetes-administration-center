// Normalize core/v1 Event and events.k8s.io/v1 Event into one shape.
// https://kubernetes.io/docs/reference/kubernetes-api/cluster-resources/event-v1/
export type KEvent = { uid: string; type: string; reason: string; message: string; kind: string; name: string; namespace?: string; count: number; first?: string; last?: string; source?: string };

export function normalizeEvent(e: any): KEvent {
  const regarding = e.regarding ?? e.involvedObject ?? {};
  return {
    uid: e.metadata?.uid ?? `${e.metadata?.name}`,
    type: e.type ?? 'Normal',
    reason: e.reason ?? '',
    message: e.note ?? e.message ?? '',
    kind: regarding.kind ?? '', name: regarding.name ?? '', namespace: regarding.namespace ?? e.metadata?.namespace,
    count: e.series?.count ?? e.deprecatedCount ?? e.count ?? 1,
    first: e.deprecatedFirstTimestamp ?? e.firstTimestamp ?? e.eventTime ?? e.metadata?.creationTimestamp,
    last: e.series?.lastObservedTime ?? e.deprecatedLastTimestamp ?? e.lastTimestamp ?? e.eventTime ?? e.metadata?.creationTimestamp,
    source: e.reportingController ?? e.source?.component ?? e.deprecatedSource?.component,
  };
}

export const eventsFor = (events: KEvent[], kind: string, ns: string | undefined, name: string) =>
  events.filter((e) => e.kind === kind && e.name === name && (e.namespace ?? '') === (ns ?? '')).sort((a, b) => String(a.last).localeCompare(String(b.last)));
