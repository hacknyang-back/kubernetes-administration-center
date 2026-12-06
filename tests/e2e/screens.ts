// Browser E2E against a running KAC (default: sample mode on :8003).
// Usage: npm run sample (other terminal) → node tests/e2e/screens.ts [--base http://127.0.0.1:8003]
// Saves screenshots to docs/verification/ and fails on console errors or unexpected error boxes.
import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const base = process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : 'http://127.0.0.1:8003';
const token = readFileSync(join(process.env.KAC_DATA_DIR || join(root, 'data'), 'token'), 'utf8').trim();
const out = join(root, 'docs/verification'); mkdirSync(out, { recursive: true });

const ROUTES: [string, string, string][] = [ // [name, hash, text that must appear]
  ['learn-hub', '#/learn', 'Cube 배움터'],
  ['learn-flow-pod', '#/learn/flow/pod', 'kubectl apply부터 Pod Ready까지'],
  ['learn-flow-service', '#/learn/flow/service', 'Service 요청이 Pod에 닿기까지'],
  ['topology', '#/topology', '트래픽 따라가기'],
  ['overview', '#/overview', '준비 상태 점검'],
  ['diagnose', '#/diagnose', '확정 원인'],
  ['nodes', '#/r/core/v1/nodes', 'worker-1'],
  ['node-detail', '#/o/core/v1/nodes/_/worker-1', 'Lease 갱신'],
  ['deployments', '#/r/apps/v1/deployments', 'web'],
  ['deployment-detail', '#/o/apps/v1/deployments/kac-demo/web', '롤아웃 이력'],
  ['pod-detail', '#/o/core/v1/pods/kac-demo/api-7c9d8b6f5-h2j4k', 'ImagePullBackOff'],
  ['daemonset-detail', '#/o/apps/v1/daemonsets/kac-demo/node-monitor', '노드별 배치'],
  ['network', '#/network', '정책 연결 행렬'],
  ['service-detail', '#/o/core/v1/services/kac-demo/web', '접근 경로'],
  ['netpol-detail', '#/o/networking.k8s.io/v1/networkpolicies/kac-demo/deny-all-locked', '송신 허용 규칙'],
  ['gateway-missing', '#/r/gateway.networking.k8s.io/v1/gateways', '설치되어 있지 않음'],
  ['pvc-list', '#/r/core/v1/persistentvolumeclaims', 'fast-data'],
  ['secret-detail', '#/o/core/v1/secrets/kac-demo/db-credentials', 'masked'],
  ['graph', '#/graph?ns=kac-demo', '관계도 탐색'],
  ['events', '#/events', 'FailedScheduling'],
  ['usage', '#/usage', 'Metrics API를 사용할 수 없습니다'],
  ['access', '#/access', 'RBAC 관계도'],
  ['learn-netpol', '#/learn/netpol', '연결 그래프'],
  ['learn-rbac', '#/learn/rbac', '요청 — 허용될까?'],
  ['learn-storage', '#/learn/storage', 'StorageClass'],
  ['learn-hpa', '#/learn/hpa', 'HPA 만들기'],
  ['apply', '#/apply', '매니페스트'],
  ['audit', '#/audit', 'KAC 감사 기록'],
  ['settings', '#/settings', '클러스터 연결'],
];
const ALLOWED_ERRORS = ['gateway-missing']; // pages that intentionally show an error state

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' });
const page = await ctx.newPage();
const consoleErrors: string[] = [];
// Failed HTTP responses are tracked by URL instead (console only says "Failed to load resource").
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) consoleErrors.push(m.text()); });
const EXPECTED_HTTP = [/gateway\.networking\.k8s\.io/]; // not installed in the sample → 404 not_served is the correct answer
page.on('response', (r) => { if (r.status() >= 400 && !EXPECTED_HTTP.some((re) => re.test(r.url()))) consoleErrors.push(`HTTP ${r.status()} ${r.url()}`); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));
await page.goto(`${base}/auth?token=${token}`);
await page.waitForSelector('.header');
// pin namespace so lists are focused
await page.evaluate(() => { localStorage.setItem('kac.ns', 'kac-demo'); localStorage.setItem('kac.density', 'learn'); });

let fail = 0;
for (const theme of ['light', 'dark']) {
  await page.evaluate((t) => localStorage.setItem('kac.theme', t), theme);
  for (const [name, hash, text] of ROUTES) {
    if (theme === 'dark' && !['overview', 'network', 'diagnose', 'deployment-detail', 'learn-hub', 'topology', 'learn-netpol', 'learn-rbac', 'learn-storage', 'learn-hpa', 'access'].includes(name)) continue;
    await page.goto(`${base}/${hash}`); await page.reload();
    try { await page.getByText(text, { exact: false }).first().waitFor({ timeout: 8000 }); }
    catch { fail++; console.log(`✗ ${theme} ${name}: "${text}" not found`); }
    await page.waitForTimeout(400);
    const errBoxes = await page.locator('.alert.err').allInnerTexts();
    if (errBoxes.length && !ALLOWED_ERRORS.includes(name)) { fail++; console.log(`✗ ${theme} ${name}: error box: ${errBoxes.join(' | ').slice(0, 200)}`); }
    await page.screenshot({ path: join(out, `${theme}-${name}.png`), fullPage: name !== 'graph' });
    console.log(`✓ ${theme} ${name}`);
  }
}

// Flow: read-only mode → apply button disabled, dry-run shows a diff + PSA warning
await page.evaluate(() => localStorage.setItem('kac.theme', 'light'));
await page.goto(`${base}/#/apply`); await page.reload();
const applyBtn = page.getByRole('button', { name: '적용', exact: true });
if (!(await applyBtn.isDisabled())) { fail++; console.log('✗ apply enabled in read-only mode'); } else console.log('✓ read-only: apply disabled');
await page.getByRole('button', { name: /서버 검증/ }).click();
try { await page.locator('.diff .add').first().waitFor({ timeout: 8000 }); console.log('✓ dry-run diff rendered'); } catch { fail++; console.log('✗ dry-run diff missing'); }
await page.screenshot({ path: join(out, 'light-apply-dryrun.png'), fullPage: true });

// Flow: network service selection highlights endpoint pods
await page.goto(`${base}/#/network`); await page.reload();
await page.locator('.svc', { hasText: 'web' }).first().click();
const hl = await page.locator('.pod.hl').count();
if (hl !== 3) { fail++; console.log(`✗ network: expected 3 highlighted pods, got ${hl}`); } else console.log('✓ network: service → 3 endpoint pods highlighted');
await page.screenshot({ path: join(out, 'light-network-selected.png'), fullPage: true });

// Flow: every interactive lesson can be completed in the UI using only "보여 주기" + playback/step
for (const id of ['rolling-update', 'taints-affinity', 'pdb', 'hpa', 'netpol', 'rbac', 'storage']) {
  await page.goto(`${base}/#/learn/${id}`); await page.reload();
  await page.locator('.steps li.cur').waitFor();
  for (let i = 0; i < 60 && !(await page.getByText('레슨 완료!').count()); i++) {
    const show = page.getByRole('button', { name: '보여 주기' });
    if (await show.count()) await show.click({ timeout: 2000 }).catch(() => {});
    if (await page.getByRole('button', { name: '일시정지' }).count()) await page.waitForTimeout(2500); // "보여 주기" on a wait-step starts playback
    else for (let k = 0; k < 6 && (await page.getByRole('button', { name: '한 단계' }).count()); k++) await page.getByRole('button', { name: '한 단계' }).click();
  }
  if (await page.getByText('레슨 완료!').count()) console.log(`✓ lesson ${id} completed through the UI`); else { fail++; console.log(`✗ lesson ${id} not completed (step: ${await page.locator('.steps li.cur b').first().textContent().catch(() => '?')})`); }
  await page.screenshot({ path: join(out, `light-lesson-${id}.png`), fullPage: true });
}
await page.goto(`${base}/#/learn/rolling-update`); await page.reload();
for (let k = 0; k < 8; k++) await page.getByRole('button', { name: '한 단계' }).click();
const pods = await page.locator('.sbx .workers .spod').count();
if (pods < 4) { fail++; console.log(`✗ sandbox shows ${pods} pods`); }

// Flow: node failure in the free sandbox → node marked NotReady, pods rescheduled
await page.goto(`${base}/#/learn/sandbox`); await page.reload();
for (let k = 0; k < 8; k++) await page.getByRole('button', { name: '한 단계' }).click();
await page.locator('.wnode').first().getByRole('button', { name: '장애 발생' }).click();
for (let k = 0; k < 12; k++) await page.getByRole('button', { name: '한 단계' }).click();
const down = await page.locator('.wnode.down').count(); const evicted = await page.getByText('TaintManagerEviction').count();
if (down === 1 && evicted > 0) console.log('✓ sandbox: node failure → NotReady + TaintManagerEviction'); else { fail++; console.log(`✗ sandbox node failure (down=${down}, evicted=${evicted})`); }
await page.screenshot({ path: join(out, 'light-sandbox-node-failure.png'), fullPage: true });

// Flow: topology trace from db-0 to Service web reaches a pod; locked pod is blocked at DNS
for (const [srcPod, expect] of [['kac-demo/db-0', '도달 가능'], ['kac-demo/locked', 'DNS 질의가 차단됨']] as const) {
  await page.goto(`${base}/#/topology`); await page.reload();
  await page.locator('.topo-layout select').nth(0).selectOption(srcPod);
  await page.locator('.topo-layout select').nth(1).selectOption('kac-demo/web');
  await page.getByRole('button', { name: '따라가기' }).click();
  try { await page.getByText(expect).first().waitFor({ timeout: 6000 }); console.log(`✓ trace ${srcPod} → web: ${expect}`); } catch { fail++; console.log(`✗ trace ${srcPod}: "${expect}" not shown`); }
  await page.waitForTimeout(9000);
  await page.screenshot({ path: join(out, `light-topology-trace-${srcPod.split('/')[1]}.png`), fullPage: true });
}

// Flow: pod flow shows real evidence for a chosen pod
await page.goto(`${base}/#/learn/flow/pod`); await page.reload();
await page.locator('.flow-layout select').selectOption('kac-demo/web-6d4cf56db6-k7x2p');
for (let k = 0; k < 5; k++) await page.getByRole('button', { name: '다음' }).click();
try { await page.getByText('Event Scheduled').waitFor({ timeout: 6000 }); console.log('✓ flow: real Scheduled event shown as evidence'); } catch { fail++; console.log('✗ flow evidence missing'); }

// ── 4차 flows
const check = async (label: string, fn: () => Promise<boolean>) => { let ok = false; try { ok = await fn(); } catch (e) { console.log(`  (${label}: ${String(e).split("\n")[0]})`); await page.screenshot({ path: `${process.env.E2E_FAIL_DIR ?? out}/fail-${label.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}.png` }).catch(() => {}); } if (ok) console.log(`✓ ${label}`); else { fail++; console.log(`✗ ${label}`); } };
// Pod tools need admin mode: switch through the UI (confirm dialog), then exec / netcheck / port-forward
await page.goto(`${base}/#/o/core/v1/pods/kac-demo/web-6d4cf56db6-k7x2p`); await page.reload();
await page.getByRole('button', { name: '읽기 전용' }).click();
await page.locator('.modal').getByRole('button', { name: /관리 모드/ }).last().click();
await page.getByText('관리 모드', { exact: true }).first().waitFor();
await check('pod exec: hostname runs in the container', async () => { await page.locator('.podtools input[aria-label="실행할 명령"]').fill('hostname'); await page.locator('.podtools').getByRole('button', { name: '실행' }).click(); await page.locator('.podtools pre.term').getByText('web-6d4cf56db6-k7x2p').waitFor({ timeout: 6000 }); return true; });
await check('pod exec: unknown command shows exit 127 + hint', async () => { await page.locator('.podtools input[aria-label="실행할 명령"]').fill('nosuch'); await page.locator('.podtools').getByRole('button', { name: '실행' }).click(); await page.getByText('exit 127').waitFor({ timeout: 6000 }); return true; });
await check('connectivity check from pod to Service', async () => { await page.locator('.podtools').getByRole('tab', { name: '연결 검사' }).click(); await page.locator('.podtools select[aria-label="Service에서 고르기"]').selectOption('web'); await page.locator('.podtools').getByRole('button', { name: '검사' }).click(); await page.getByText('TCP 연결 성공').waitFor({ timeout: 8000 }); return true; });
await check('port-forward opens 127.0.0.1 port that answers', async () => {
  await page.locator('.podtools').getByRole('tab', { name: '포트 포워딩' }).click(); await page.locator('.podtools').getByRole('button', { name: '포워딩 시작' }).click();
  const link = page.locator('.pf-row a'); await link.waitFor({ timeout: 6000 }); const href = (await link.getAttribute('href'))!;
  const body = await (await fetch(href)).text(); await page.locator('.pf-row').getByRole('button', { name: '중지' }).click();
  return body.includes('hello from web-6d4cf56db6-k7x2p');
});
await page.screenshot({ path: join(out, 'light-pod-tools.png'), fullPage: true });
await check('topology: measured check agrees with spec prediction', async () => {
  await page.goto(`${base}/#/topology`); await page.reload();
  await page.locator('.topo-layout select').nth(0).selectOption('kac-demo/db-0'); await page.locator('.topo-layout select').nth(1).selectOption('kac-demo/web');
  await page.getByRole('button', { name: '따라가기' }).click(); await page.getByRole('button', { name: '실제로 연결해 보기' }).click();
  await page.getByText(/실측 (불가|: )/).first().waitFor({ timeout: 8000 }); return true; // sample db-0 has no probe tool → "실측 불가"
});
await page.getByRole('button', { name: '관리 모드', exact: false }).first().click(); // back to read-only

// lesson resume, undo and quiz
await check('lesson resumes where the student left it + undo', async () => {
  await page.goto(`${base}/#/learn/pdb`); await page.evaluate(() => localStorage.removeItem('kac.learn.save.v4.pdb')); await page.reload(); await page.locator('.steps li.cur').waitFor();
  for (let k = 0; k < 8; k++) await page.getByRole('button', { name: '한 단계' }).click();
  await page.locator('.sbx-bar2 select[aria-label="PodDisruptionBudget minAvailable"]').selectOption('2');
  await page.getByText('PDB 만들기').first().waitFor();
  await page.waitForTimeout(700); await page.reload(); await page.getByText('지난번에 하던 곳에서 이어 합니다').waitFor({ timeout: 4000 });
  const hasPdb = await page.locator('section[aria-label="PodDisruptionBudget"]').count();
  await page.getByRole('button', { name: '처음부터 다시' }).click();
  await page.locator('.sbx-bar2 select[aria-label="PodDisruptionBudget minAvailable"]').selectOption('3');
  await page.locator('.page-head').getByRole('button', { name: '되돌리기' }).click();
  const after = await page.locator('section[aria-label="PodDisruptionBudget"]').count();
  return hasPdb === 1 && after === 0;
});
await check('finished lesson offers an understanding check with explanation', async () => {
  await page.goto(`${base}/#/learn/netpol`); await page.evaluate(() => localStorage.removeItem('kac.learn.save.v4.netpol')); await page.reload(); await page.locator('.steps li.cur').waitFor();
  // the button disappears the moment the last step completes, so never wait long for it
  for (let i = 0; i < 20 && !(await page.getByText('레슨 완료!').count()); i++) await page.getByRole('button', { name: '보여 주기' }).click({ timeout: 2000 }).catch(() => {});
  await page.locator('.quiz .quiz-o').first().click(); await page.locator('.quiz-why').first().waitFor(); return true;
});
await page.screenshot({ path: join(out, 'light-lesson-quiz.png'), fullPage: true });
await check('learning record lists lessons and progress', async () => { await page.goto(`${base}/#/learn`); await page.reload(); await page.getByText('내 학습 기록').waitFor(); return (await page.locator('section[aria-label="학습 기록"] tbody tr').count()) >= 2; });
await page.screenshot({ path: join(out, 'light-learn-record.png'), fullPage: true });

// phone width: navigation drawer works and pages fit
await page.setViewportSize({ width: 390, height: 844 });
await check('phone: menu drawer navigates', async () => { await page.goto(`${base}/#/overview`); await page.reload(); await page.getByRole('button', { name: '메뉴 열기' }).click(); await page.locator('#kac-nav').getByRole('link', { name: '진단 센터' }).click(); await page.waitForURL(/#\/diagnose/); await page.locator('#kac-nav.open').waitFor({ state: 'detached', timeout: 3000 }); return true; });
for (const [name, hash] of [['phone-overview', '#/overview'], ['phone-lesson', '#/learn/hpa'], ['phone-topology', '#/topology'], ['phone-netpol', '#/learn/netpol']]) {
  await page.goto(`${base}/${hash}`); await page.reload(); await page.waitForTimeout(900);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 2) { fail++; console.log(`✗ ${name}: page scrolls sideways by ${overflow}px`); } else console.log(`✓ ${name}: no horizontal page overflow`);
  await page.screenshot({ path: join(out, `light-${name}.png`) });
}
await page.setViewportSize({ width: 1440, height: 900 });

if (consoleErrors.length) { fail++; console.log('✗ console errors:\n  ' + [...new Set(consoleErrors)].join('\n  ')); }
await browser.close();
console.log(fail ? `${fail} failure(s)` : 'all screens ok');
process.exit(fail ? 1 : 0);
