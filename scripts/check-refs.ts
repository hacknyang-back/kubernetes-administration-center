// Verify every URL in packages/core/refs.ts responds (follows redirects). Usage: node scripts/check-refs.ts
import { REFS } from '../packages/core/refs.ts';
let bad = 0;
await Promise.all(Object.entries(REFS).map(async ([id, r]) => {
  try {
    const res = await fetch(r.url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(20000) });
    if (!res.ok) { bad++; console.log(`✗ ${res.status} ${id} ${r.url}`); }
  } catch (e: any) { bad++; console.log(`✗ ERR ${id} ${r.url} ${e.message}`); }
}));
console.log(bad ? `${bad} broken` : `all ${Object.keys(REFS).length} ok`);
process.exit(bad ? 1 : 0);
