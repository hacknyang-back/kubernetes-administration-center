// Label selector semantics.
// https://kubernetes.io/docs/concepts/overview/working-with-objects/labels/#label-selectors
export type LabelSelector = { matchLabels?: Record<string, string>; matchExpressions?: { key: string; operator: string; values?: string[] }[] };

/** metav1.LabelSelector. `null/undefined` selects nothing; `{}` selects everything. */
export function matchSelector(sel: LabelSelector | null | undefined, labels: Record<string, string> = {}): boolean {
  if (!sel) return false;
  for (const [k, v] of Object.entries(sel.matchLabels ?? {})) if (labels[k] !== v) return false;
  for (const e of sel.matchExpressions ?? []) {
    const has = Object.hasOwn(labels, e.key);
    const vals = e.values ?? [];
    switch (e.operator) {
      case 'In': if (!has || !vals.includes(labels[e.key])) return false; break;
      case 'NotIn': if (has && vals.includes(labels[e.key])) return false; break;
      case 'Exists': if (!has) return false; break;
      case 'DoesNotExist': if (has) return false; break;
      default: return false;
    }
  }
  return true;
}

/** Service-style map selector. Empty/missing selects nothing (Service without selector). */
export function matchMap(sel: Record<string, string> | null | undefined, labels: Record<string, string> = {}): boolean {
  if (!sel || Object.keys(sel).length === 0) return false;
  return Object.entries(sel).every(([k, v]) => labels[k] === v);
}

export function selectorString(sel: LabelSelector | Record<string, string> | null | undefined): string {
  if (!sel) return '';
  if (!('matchLabels' in sel) && !('matchExpressions' in sel)) return Object.entries(sel as Record<string, string>).map(([k, v]) => `${k}=${v}`).join(',');
  const s = sel as LabelSelector;
  return [
    ...Object.entries(s.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`),
    ...(s.matchExpressions ?? []).map((e) => e.operator === 'Exists' ? e.key : e.operator === 'DoesNotExist' ? `!${e.key}` : `${e.key} ${e.operator === 'In' ? 'in' : 'notin'} (${(e.values ?? []).join(',')})`),
  ].join(',');
}
