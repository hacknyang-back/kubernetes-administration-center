// 학습 진행 저장 (이 브라우저의 localStorage). 서버나 클러스터로 보내지 않는다.
// shortcut: per-browser only — move to the KAC server (data/) if several students share one KAC.
const DONE = 'kac.learn.done';           // { [lessonId]: true } — 2차부터 쓰던 형식 유지
const LOG = 'kac.learn.log';             // 학습 기록
const SAVE = (id: string) => `kac.learn.save.v4.${id}`; // 레슨 상태 스냅샷 (엔진 상태 + 단계)

export type LogEv = { id: string; ev: 'start' | 'resume' | 'step' | 'complete' | 'reset' | 'quiz'; at: string; detail?: string };
export type Saved = { st: any; stepIdx: number; selected: string | null; savedAt: string };

const read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const write = (k: string, v: any) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota or private mode: progress just isn't kept */ } };

export const readDone = () => read<Record<string, boolean>>(DONE, {});
export const markDone = (id: string) => write(DONE, { ...readDone(), [id]: true });
export const readLog = () => read<LogEv[]>(LOG, []);
export function logEv(id: string, ev: LogEv['ev'], detail?: string) {
  const l = readLog(); l.push({ id, ev, at: new Date().toISOString(), detail });
  write(LOG, l.slice(-500));
}
export const loadState = (id: string) => read<Saved | null>(SAVE(id), null);
export const saveState = (id: string, s: Omit<Saved, 'savedAt'>) => write(SAVE(id), { ...s, savedAt: new Date().toISOString() });
export const clearState = (id: string) => { try { localStorage.removeItem(SAVE(id)); } catch {} };

/** Per-lesson summary for the hub: done, last activity, best quiz score. */
export function summary(id: string) {
  const evs = readLog().filter((e) => e.id === id);
  const quiz = evs.filter((e) => e.ev === 'quiz').map((e) => e.detail ?? '');
  return { done: !!readDone()[id], last: evs.at(-1)?.at ?? null, completedAt: evs.filter((e) => e.ev === 'complete').at(-1)?.at ?? null, quiz: quiz.at(-1) ?? null, saved: loadState(id) };
}
export function exportAll() {
  const saves = Object.keys(localStorage).filter((k) => k.startsWith('kac.learn.save.v4.')).map((k) => k.slice('kac.learn.save.v4.'.length));
  return { app: 'HackNyang KAC Cube 배움터', exportedAt: new Date().toISOString(), done: readDone(), log: readLog(), inProgress: saves };
}
export function resetAll() {
  for (const k of Object.keys(localStorage)) if (k.startsWith('kac.learn.')) localStorage.removeItem(k);
}
