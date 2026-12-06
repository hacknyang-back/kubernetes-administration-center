// Line diff (LCS) for "current vs dry-run result" previews, plus noise stripping.
export type DiffLine = { op: ' ' | '+' | '-'; text: string };

export function lineDiff(a: string, b: string): DiffLine[] {
  const A = a.split('\n'), B = b.split('\n');
  const n = A.length, m = B.length;
  if (n * m > 4_000_000) return [...A.map((t) => ({ op: '-' as const, text: t })), ...B.map((t) => ({ op: '+' as const, text: t }))]; // shortcut: huge docs show full replace, upgrade to Myers diff if this bites
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push({ op: ' ', text: A[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: '-', text: A[i++] });
    else out.push({ op: '+', text: B[j++] });
  }
  while (i < n) out.push({ op: '-', text: A[i++] });
  while (j < m) out.push({ op: '+', text: B[j++] });
  return out;
}

/** Remove server-managed noise so a diff shows intent, not bookkeeping. */
export function stripForDiff(o: any) {
  if (!o) return o;
  const c = structuredClone(o);
  if (c.metadata) for (const k of ['managedFields', 'resourceVersion', 'generation', 'uid', 'creationTimestamp']) delete c.metadata[k];
  delete c.status;
  return c;
}
