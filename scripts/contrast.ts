// WCAG contrast check for design tokens (AA: text 4.5:1, large/UI 3:1). Usage: node scripts/contrast.ts
const lum = (hex: string) => { const c = hex.replace('#', '').match(/../g)!.map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const pairs: [string, string, string, number][] = [
  ['light primary button (white on)', '#FFFFFF', '#6B35D6', 4.5], ['light accent text on surface', '#6B35D6', '#FFFFFF', 4.5], ['light accent text on bg', '#6B35D6', '#F5F3FA', 4.5],
  ['light muted on surface', '#5E5A70', '#FFFFFF', 4.5], ['light ok', '#157F3B', '#FFFFFF', 4.5], ['light warn', '#9A5200', '#FFFFFF', 4.5], ['light err', '#C42121', '#FFFFFF', 4.5], ['light info', '#1667A8', '#FFFFFF', 4.5],
  ['header text on navy', '#FFFFFF', '#0C1622', 4.5], ['KAC brand on navy', '#A46CF2', '#0C1622', 4.5], ['header muted on navy', '#A9B4C4', '#0C1622', 4.5],
  ['dark accent text on surface', '#C4A1FF', '#151326', 4.5], ['dark primary button (white on)', '#FFFFFF', '#7B45E6', 4.5], ['dark muted', '#A39DB8', '#151326', 4.5],
  ['dark ok', '#4ADE80', '#151326', 4.5], ['dark warn', '#FBBF24', '#151326', 4.5], ['dark err', '#F87171', '#151326', 4.5], ['dark info', '#60B6F5', '#151326', 4.5], ['dark text', '#ECE9F6', '#0E0C1A', 4.5],
  ['focus ring light (UI 3:1)', '#8A50F8', '#FFFFFF', 3], ['focus ring dark', '#A46CF2', '#151326', 3],
];
let bad = 0;
for (const [name, fg, bg, min] of pairs) { const r = ratio(fg, bg); if (r < min) bad++; console.log(`${r >= min ? '✓' : '✗'} ${r.toFixed(2).padStart(5)}  ${name}  ${fg} on ${bg}`); }
process.exit(bad ? 1 : 0);
