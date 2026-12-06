import { useEffect, useRef, useState } from 'react';
import { GraduationCap, ExternalLink, Info, RotateCcw, Undo2, Download, History, Play, Pause, ChevronLeft, ChevronRight, CheckCircle2, Circle, Wand2, Boxes, Network, Workflow, ArrowLeft, Clock } from 'lucide-react';
import { SIMPLIFICATIONS } from '../../../../packages/core/sim.ts';
import { LESSONS, QUIZ, type Lesson, type Track, type Quiz } from '../../../../packages/core/lessons.ts';
import { ENGINES } from '../../../../packages/core/engines.ts';
import { readDone, markDone, logEv, loadState, saveState, clearState, summary, exportAll, resetAll, readLog } from '../lib/progress.ts';
import { NetpolLabView, RbacLabView, StorageLabView } from '../components/Labs.tsx';
import { FLOWS, type Flow } from '../lib/flows.ts';
import { Sandbox } from '../components/Sandbox.tsx';
import { Card, Cmd, Refs, Src, Health, fmtTime } from '../components/ui.tsx';
import { CubeMascot } from '../components/Cube.tsx';
import { useApp, useFetch } from '../lib/state.tsx';
import { api } from '../lib/api.ts';

export function Learn({ path }: { path: string[] }) {
  const [a, b] = path;
  if (a === 'flow') { const f = FLOWS.find((x) => x.id === b); return f ? <FlowPlayer flow={f} /> : <Hub />; }
  if (a === 'sandbox') return <LessonPlayer lesson={null} />;
  const l = LESSONS.find((x) => x.id === a);
  return l ? <LessonPlayer key={l.id} lesson={l} /> : <Hub />;
}

function Hub() {
  const done = readDone(); const [, bump] = useState(0);
  return (
    <div className="page">
      <div className="learn-hero">
        <CubeMascot size={96} mood="happy" />
        <div>
          <h1>Cube 배움터</h1>
          <p>Kubernetes가 <b>왜</b> 그렇게 움직이는지 직접 눌러 보며 익힙니다. 샌드박스는 브라우저 안의 <b>개념 시뮬레이터</b>라 실제 클러스터에 아무 영향이 없고, 흐름 재생은 연결된 클러스터의 <b>실제 Event·조건</b>을 증거로 붙여 보여 줍니다.</p>
        </div>
      </div>
      <h2 className="sec-title"><Boxes />실습 — 직접 조작하는 레슨 <Src s="concept" /></h2>
      <div className="track-bar" aria-label="트랙별 진행">{TRACKS.map((t) => { const ls = LESSONS.filter((l) => l.track === t); const n = ls.filter((l) => done[l.id]).length;
        return <a key={t} className="track-pill" href={`#/learn#t-${t}`} onClick={(e) => { e.preventDefault(); document.getElementById(`t-${t}`)?.scrollIntoView({ behavior: 'smooth' }); }}><b>{t}</b><span className="small mono">{n}/{ls.length}</span><i style={{ width: `${(n / ls.length) * 100}%` }} /></a>; })}</div>
      {TRACKS.map((t) => <section key={t} id={`t-${t}`} className="track"><h3 className="track-h">{t}</h3><div className="lesson-grid">
        {LESSONS.filter((l) => l.track === t).map((l) => (
          <a key={l.id} className="lesson-card" href={`#/learn/${l.id}`}>
            <div className="row"><span className={`badge lvl-${l.level}`}>{l.level}</span><span className="badge outline">{ENGINE_LABEL[l.engine ?? 'cluster']}</span><span className="small muted"><Clock size={12} /> {l.minutes}분 · {l.steps.length}단계</span>{done[l.id] ? <Health h="ok">완료</Health> : loadState(l.id) && <Health h="info">진행 중</Health>}</div>
            <h3>{l.title}</h3><p className="small">{l.summary}</p>
            <div className="chips">{l.concepts.map((c) => <span key={c} className="chip">{c}</span>)}</div>
          </a>
        ))}
        {t === '컨트롤 루프' && <a className="lesson-card free" href="#/learn/sandbox"><div className="row"><span className="badge outline">자유</span></div><h3>자유 실습 샌드박스</h3><p className="small">과제 없이 스케일, 이미지, 노드 장애, taint, PDB, HPA를 마음대로 섞어 보세요.</p></a>}
      </div></section>)}
      <Simplifications />
      <Record onChange={() => bump((x) => x + 1)} />
      <h2 className="sec-title"><Workflow />흐름 재생 — 컴포넌트 간 메시지 <Src s="concept" /> + <Src s="observed" /></h2>
      <div className="lesson-grid">
        {FLOWS.map((f) => <a key={f.id} className="lesson-card" href={`#/learn/flow/${f.id}`}><h3>{f.title}</h3><p className="small">{f.summary}</p><div className="small muted">{f.steps.length}단계 · {f.lanes.map((l) => l.label).join(' · ')}</div></a>)}
      </div>
      <h2 className="sec-title"><Network />실제 클러스터에서 보기 <Src s="observed" /></h2>
      <div className="lesson-grid">
        <a className="lesson-card" href="#/topology"><h3>클러스터 토폴로지</h3><p className="small">Control Plane, 노드, 시스템 에이전트, Pod, Service 연결을 한 장에. "트래픽 따라가기"로 Pod→Service 경로를 실제 객체 위에서 재생합니다.</p></a>
        <a className="lesson-card" href="#/network"><h3>네트워크 3계층</h3><p className="small">Node·Pod·Service 네트워크를 분리해 보고 NetworkPolicy를 시뮬레이션합니다.</p></a>
        <a className="lesson-card" href="#/diagnose"><h3>진단 센터</h3><p className="small">실제 장애의 원인을 근거와 함께 읽는 연습.</p></a>
      </div>
    </div>
  );
}

const TRACKS: Track[] = ['컨트롤 루프', '스케줄링', '네트워크', '스토리지', '보안', '운영'];
const ENGINE_LABEL = { cluster: '클러스터 샌드박스', netpol: '정책 실험실', rbac: '권한 실험실', storage: '스토리지 실험실' } as const;

function Record({ onChange }: { onChange: () => void }) {
  const log = readLog(); const rows = LESSONS.map((l) => ({ l, s: summary(l.id) })).filter((x) => x.s.last);
  const download = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(exportAll(), null, 2)], { type: 'application/json' })); a.download = `kac-learning-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(a.href); };
  return (
    <section className="card" style={{ marginTop: 14 }} aria-label="학습 기록"><div className="card-h"><h3 className="row"><History size={16} />내 학습 기록</h3>
      <div className="row"><button className="btn sm" onClick={download} disabled={!log.length}><Download />기록 내보내기 (JSON)</button><button className="btn sm danger" disabled={!log.length} onClick={() => { if (confirm('이 브라우저에 저장된 학습 진행·기록·이어 하기 상태를 모두 지울까요?')) { resetAll(); onChange(); } }}>모두 초기화</button></div></div>
      <div className="card-b">
        {rows.length ? <table className="t compact"><thead><tr><th>레슨</th><th>상태</th><th>이해 확인</th><th>마지막 활동</th></tr></thead><tbody>
          {rows.map(({ l, s }) => <tr key={l.id}><td><a href={`#/learn/${l.id}`}>{l.title}</a></td><td>{s.done ? <Health h="ok">완료 {s.completedAt ? fmtTime(s.completedAt) : ''}</Health> : s.saved ? <Health h="info">{Math.min(s.saved.stepIdx + 1, l.steps.length)}/{l.steps.length}단계 진행 중</Health> : <Health h="idle">시작함</Health>}</td><td className="mono small">{s.quiz ?? '—'}</td><td className="small">{s.last ? fmtTime(s.last) : '—'}</td></tr>)}
        </tbody></table> : <div className="small muted">아직 기록이 없습니다. 레슨을 시작하면 진행 상태가 이 브라우저에 저장되어, 다음에 열 때 이어서 할 수 있습니다.</div>}
        <div className="small muted" style={{ marginTop: 6 }}>기록은 이 브라우저(localStorage)에만 저장되며 서버나 클러스터로 보내지 않습니다.</div>
      </div>
    </section>
  );
}

function Simplifications() {
  return <details className="card simpl"><summary className="card-h"><h3><Info size={15} /> 샌드박스와 실제 Kubernetes의 차이 (시간 압축·단순화)</h3></summary><div className="card-b">
    <table className="t compact"><thead><tr><th>주제</th><th>샌드박스</th><th>실제 클러스터</th></tr></thead><tbody>{SIMPLIFICATIONS.map((x) => <tr key={x.topic}><td><b className="small">{x.topic}</b></td><td className="small">{x.sim}</td><td className="small">{x.real}</td></tr>)}</tbody></table>
    <div className="small muted">NetworkPolicy·RBAC 실험실의 판정은 KAC가 실제 클러스터 분석에 쓰는 것과 같은 평가 코드(스펙 의미)로 계산한 <b>파생값</b>입니다. 실제 차단 여부는 CNI 지원, 실제 권한은 API Server의 AccessReview가 최종 기준입니다.</div>
  </div></details>;
}


function LessonPlayer({ lesson }: { lesson: Lesson | null }) {
  const engine = lesson?.engine ?? 'cluster'; const eng = ENGINES[engine];
  const key = lesson?.id ?? 'sandbox';
  const init = () => eng.init(lesson?.preset ?? {});
  const [resumed] = useState(() => loadState(key));
  const [st, setSt] = useState<any>(() => resumed?.st ?? init());
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(900);
  const [selected, setSelected] = useState<string | null>(resumed?.selected ?? null);
  const [stepIdx, setStepIdx] = useState(resumed?.stepIdx ?? 0);
  const [notice, setNotice] = useState(!!resumed);
  const past = useRef<{ st: any; stepIdx: number }[]>([]); const [canUndo, setCanUndo] = useState(false);
  const steps = lesson?.steps ?? [];
  const finished = !!lesson && stepIdx >= steps.length;
  const ui = { selectedPod: selected, selected };

  useEffect(() => { logEv(key, resumed ? 'resume' : 'start'); }, []);
  useEffect(() => { if (!playing || !eng.tick) return; const h = setInterval(() => setSt((s: any) => eng.tick!(s)), speed); return () => clearInterval(h); }, [playing, speed]);
  // keep the lesson where the student left it (debounced; ticks are frequent)
  useEffect(() => { const h = setTimeout(() => saveState(key, { st, stepIdx, selected }), 400); return () => clearTimeout(h); }, [st, stepIdx, selected]);
  // advance through steps once the current one is satisfied (each step only after the previous)
  useEffect(() => {
    if (!lesson) return;
    let i = stepIdx; while (i < steps.length && steps[i].done(st, ui)) i++;
    if (i !== stepIdx) {
      for (let k = stepIdx; k < i; k++) logEv(key, 'step', `${k + 1}. ${steps[k].title}`);
      setStepIdx(i); if (i >= steps.length) { markDone(lesson.id); logEv(key, 'complete'); setPlaying(false); }
    }
  }, [st, selected]);
  // don't keep a selection on a sandbox pod that no longer exists
  useEffect(() => { if (engine === 'cluster' && selected && !st.pods.some((p: any) => p.name === selected)) setSelected(null); }, [st]);

  const doAct = (a: any) => {
    past.current = [...past.current, { st, stepIdx }].slice(-30); setCanUndo(true);
    setSt((s: any) => eng.act(s, a));
  };
  const undo = () => {
    const prev = past.current.pop(); setCanUndo(past.current.length > 0);
    if (prev) { setPlaying(false); setSt(prev.st); setStepIdx(prev.stepIdx); }
  };
  const show = () => {
    const s = steps[stepIdx]?.solve?.(st);
    if (s && 'select' in s) setSelected(s.select); else if (s) doAct(s); else if (eng.tick) setPlaying(true);
  };
  const reset = () => { past.current = []; setCanUndo(false); clearState(key); logEv(key, 'reset'); setSt(init()); setStepIdx(0); setSelected(null); setPlaying(false); setNotice(false); };
  const coach = !finished ? steps[stepIdx]?.coach : undefined;
  const tickOnce = () => eng.tick && setSt((s: any) => eng.tick!(s));

  return (
    <div className="page wide">
      <div className="page-head"><div className="title"><a href="#/learn" className="small"><ArrowLeft size={13} /> 배움터</a><h1>{lesson?.title ?? '자유 실습 샌드박스'}</h1>
        <p>{engine === 'cluster' || engine === 'storage' ? <>개념 시뮬레이터 <Src s="concept" /> — 실제 클러스터와 무관하며, Event reason과 메시지는 실제 컴포넌트가 남기는 형식을 따릅니다. 시간은 압축되어 있습니다.</>
          : <>실험실 <Src s="derived" /> — 실제 {engine === 'netpol' ? 'NetworkPolicy' : 'RBAC'} 객체를 KAC의 평가 코드로 판정합니다. 클러스터에는 아무것도 적용되지 않습니다.</>}</p></div>
        <div className="actions"><button className="btn" onClick={undo} disabled={!canUndo} title="마지막 조작 직전 상태로 (최대 30번)"><Undo2 />되돌리기</button><button className="btn" onClick={() => { if (confirm('이 실습을 처음 상태로 되돌릴까요? 진행 중인 상태가 지워집니다.')) reset(); }}><RotateCcw />처음부터</button></div></div>
      {notice && resumed && <div className="alert info resume" role="status"><div className="small">지난번에 하던 곳에서 이어 합니다 ({fmtTime(resumed.savedAt)} 저장 · {lesson && resumed.stepIdx >= steps.length ? '완료한 상태' : lesson ? `${resumed.stepIdx + 1}단계` : `t=${resumed.st?.t ?? 0}`}). <button className="btn sm" onClick={reset}>처음부터 다시</button> <button className="btn sm" onClick={() => setNotice(false)}>닫기</button></div></div>}
      {coach && <style>{`.lesson-layout [data-coach="${coach}"] { animation: kac-coach 1.6s ease-in-out infinite; border-radius: 10px; }`}</style>}
      <div className={lesson ? 'lesson-layout' : ''}>
        {lesson && (
          <aside className="lesson-panel" aria-label="학습 단계">
            <div className="lesson-progress" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={Math.min(stepIdx, steps.length)} aria-label="레슨 진행"><i style={{ width: `${(Math.min(stepIdx, steps.length) / steps.length) * 100}%` }} /></div>
            <ol className="steps">
              {steps.map((s, i) => (
                <li key={i} className={i < stepIdx ? 'done' : i === stepIdx ? 'cur' : ''}>
                  <div className="row">{i < stepIdx ? <CheckCircle2 className="ok" aria-label="완료" /> : <Circle aria-hidden />}<b>{i + 1}. {s.title}</b></div>
                  {i === stepIdx && <div className="step-b">
                    <p>{s.body}</p>
                    <div className="task"><b>할 일</b> {s.task}</div>
                    {s.kubectl && <Cmd cmd={s.kubectl} />}
                    <div className="row"><button className="btn sm" onClick={show}><Wand2 />보여 주기</button>{canUndo && <button className="btn sm" onClick={undo}><Undo2 />한 번 되돌리기</button>}</div>
                  </div>}
                </li>
              ))}
            </ol>
            {finished && <div className="alert ok"><div><div className="ttl">레슨 완료!</div><div className="small">아래 문제로 이해를 확인하고, 같은 개념을 실제 클러스터에서도 살펴보세요. 상태를 바꿔 가며 계속 실험해도 됩니다.</div></div></div>}
            {finished && QUIZ[lesson.id] && <QuizBox id={lesson.id} items={QUIZ[lesson.id]} />}
            {lesson.real && <div className="real-links"><div className="small"><b>실제 클러스터에서 보기</b> <Src s="observed" /></div>{lesson.real.map((r) => <a key={r.href} className="btn sm" href={r.href}><ExternalLink />{r.label}</a>)}</div>}
            {lesson.caveats && <ul className="caveats small">{lesson.caveats.map((c) => <li key={c}>{c}</li>)}</ul>}
            <div style={{ marginTop: 10 }}><Refs ids={lesson.refs} /></div>
          </aside>
        )}
        {engine === 'cluster' && <Sandbox st={st} playing={playing} speed={speed} selected={selected} onAct={doAct} onTick={tickOnce} onPlay={setPlaying} onSpeed={setSpeed} onSelect={setSelected} onReset={reset} />}
        {engine === 'netpol' && <NetpolLabView st={st} onAct={doAct} selected={selected} onSelect={setSelected} />}
        {engine === 'rbac' && <RbacLabView st={st} onAct={doAct} selected={selected} onSelect={setSelected} />}
        {engine === 'storage' && <StorageLabView st={st} onAct={doAct} selected={selected} onSelect={setSelected} playing={playing} onPlay={setPlaying} onTick={tickOnce} onReset={reset} />}
      </div>
    </div>
  );
}

function QuizBox({ id, items }: { id: string; items: Quiz[] }) {
  const [ans, setAns] = useState<(number | null)[]>(() => items.map(() => null));
  const answered = ans.every((a) => a !== null); const score = ans.filter((a, i) => a === items[i].answer).length;
  useEffect(() => { if (answered) logEv(id, 'quiz', `${score}/${items.length}`); }, [answered]);
  return (
    <section className="quiz" aria-label="이해 확인">
      <div className="row"><b>이해 확인</b>{answered && <span className="badge outline">{score}/{items.length}</span>}{answered && <button className="btn sm" onClick={() => setAns(items.map(() => null))}>다시 풀기</button>}</div>
      {items.map((q, i) => (
        <fieldset key={i} className="quiz-q"><legend className="small"><b>Q{i + 1}.</b> {q.q}</legend>
          {q.options.map((o, k) => { const picked = ans[i] === k, show = ans[i] !== null; const cls = show && k === q.answer ? 'right' : picked ? 'wrong' : '';
            return <button key={k} className={`quiz-o ${cls}`} disabled={ans[i] !== null} aria-pressed={picked} onClick={() => setAns(ans.map((a, j) => (j === i ? k : a)))}>{o}</button>; })}
          {ans[i] !== null && <div className={`small quiz-why ${ans[i] === q.answer ? 'ok' : 'no'}`}>{ans[i] === q.answer ? '정답 — ' : '아쉬워요 — '}{q.why}</div>}
        </fieldset>
      ))}
    </section>
  );
}

// ── sequence-diagram player with optional real evidence from a chosen Pod
function FlowPlayer({ flow }: { flow: Flow }) {
  const app = useApp();
  const [i, setI] = useState(0); const [playing, setPlaying] = useState(false);
  const [pod, setPod] = useState(''); const [ev, setEv] = useState<any>(null);
  const pods = useFetch<any>(flow.id === 'pod' ? `/list?gvr=core/v1/pods${app.ns ? `&namespace=${encodeURIComponent(app.ns)}` : ''}` : null, [app.ns]);
  useEffect(() => { if (!playing) return; const h = setInterval(() => setI((x) => (x + 1 < flow.steps.length ? x + 1 : (setPlaying(false), x))), 1800); return () => clearInterval(h); }, [playing]);
  useEffect(() => {
    if (!pod) { setEv(null); return; }
    const [ns, name] = pod.split('/');
    api(`/object?gvr=core/v1/pods&namespace=${encodeURIComponent(ns)}&name=${encodeURIComponent(name)}`).then(setEv, () => setEv(null));
  }, [pod]);
  const s = flow.steps[i];
  const W = 140, H = 46, top = 56, laneX = (id: string) => 70 + flow.lanes.findIndex((l) => l.id === id) * W;
  const width = 70 + flow.lanes.length * W - 30, height = top + flow.steps.length * H + 20;
  const proof = ev && s.evidence ? evidenceFor(ev, s.evidence) : [];
  const ref = useRef<SVGSVGElement>(null);
  return (
    <div className="page wide">
      <div className="page-head"><div className="title"><a href="#/learn" className="small"><ArrowLeft size={13} /> 배움터</a><h1>{flow.title}</h1><p>{flow.summary}</p></div></div>
      <div className="flow-layout">
        <Card title={<div className="row"><h3>시퀀스</h3><Src s="concept" /></div>} actions={<div className="row">
          <button className="btn sm" onClick={() => setI(Math.max(0, i - 1))} disabled={i === 0} aria-label="이전"><ChevronLeft /></button>
          <button className="btn sm primary" onClick={() => { if (i === flow.steps.length - 1) setI(0); setPlaying(!playing); }}>{playing ? <><Pause />정지</> : <><Play />재생</>}</button>
          <button className="btn sm" onClick={() => setI(Math.min(flow.steps.length - 1, i + 1))} disabled={i === flow.steps.length - 1} aria-label="다음"><ChevronRight /></button>
          <span className="small mono">{i + 1}/{flow.steps.length}</span></div>}>
          <div style={{ overflowX: 'auto' }}>
            <svg ref={ref} className="seq" width={width} height={height} role="img" aria-label={`${flow.title} 시퀀스 다이어그램, ${i + 1}단계: ${s.label}`}>
              <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="context-stroke" /></marker></defs>
              {flow.lanes.map((l) => <g key={l.id}>
                <rect x={laneX(l.id) - 64} y={6} width={128} height={38} rx={8} className={`lane-box ${s.from === l.id || s.to === l.id ? 'on' : ''}`} />
                <text x={laneX(l.id)} y={23} textAnchor="middle" className="lane-t">{l.label}</text>
                <text x={laneX(l.id)} y={37} textAnchor="middle" className="lane-w">{l.where}</text>
                <line x1={laneX(l.id)} x2={laneX(l.id)} y1={44} y2={height - 6} className="lifeline" />
              </g>)}
              {flow.steps.map((m, k) => {
                const y = top + k * H + 18, x1 = laneX(m.from), x2 = laneX(m.to); const self = x1 === x2;
                const cls = k === i ? 'msg cur' : k < i ? 'msg past' : 'msg future';
                return <g key={k} className={cls} onClick={() => setI(k)} style={{ cursor: 'pointer' }}>
                  {self ? <path d={`M${x1},${y - 8} h36 v16 h-34`} markerEnd="url(#arr)" fill="none" className={m.async ? 'async' : ''} />
                    : <line x1={x1} x2={x2 + (x2 > x1 ? -4 : 4)} y1={y} y2={y} markerEnd="url(#arr)" className={m.async ? 'async' : ''} />}
                  <text x={self ? x1 + 42 : (x1 + x2) / 2} y={y - 6} textAnchor={self ? 'start' : 'middle'} className="msg-t">{k + 1}. {m.label}</text>
                  {k === i && !self && <circle r={5} className="packet"><animateMotion dur="1.2s" repeatCount="indefinite" path={`M${x1},${y} L${x2},${y}`} /></circle>}
                </g>;
              })}
            </svg>
          </div>
          <div className="small muted">점선 = watch 알림(비동기) · 실선 = 요청/응답. 단계를 클릭해 이동할 수 있습니다.</div>
        </Card>
        <div className="stack">
          <Card title={`${i + 1}. ${s.label}`}>
            <p>{s.detail}</p>
            {flow.id === 'pod' && <>
              <label className="f small">실제 Pod로 증거 보기 <Src s="observed" />
                <select className="input mono" value={pod} onChange={(e) => setPod(e.target.value)}>
                  <option value="">선택 안 함</option>
                  {(pods.data?.items ?? []).slice(0, 200).map((p: any) => <option key={p.metadata.uid} value={`${p.metadata.namespace}/${p.metadata.name}`}>{p.metadata.namespace}/{p.metadata.name}</option>)}
                </select></label>
              {pod && s.evidence && (proof.length ? <ul className="proof">{proof.map((x, k) => <li key={k}><Health h={x.ok ? 'ok' : 'idle'}>{x.label}</Health> <span className="small">{x.text}</span>{x.at && <span className="small muted"> · {fmtTime(x.at)}</span>}</li>)}</ul> : <div className="small muted">증거를 불러오는 중…</div>)}
              {pod && !s.evidence && <div className="small muted">이 단계는 Event나 조건으로 기록되지 않는 내부 동작입니다 (API Server 감사 로그·컴포넌트 로그에서만 확인 가능).</div>}
            </>}
            {flow.id === 'service' && <a className="btn sm" href="#/topology">실제 클러스터에서 트래픽 따라가기 →</a>}
          </Card>
          <Card title="이 흐름의 공식 문서"><Refs ids={flow.refs} /></Card>
        </div>
      </div>
    </div>
  );
}

function evidenceFor(ev: any, e: NonNullable<Flow['steps'][number]['evidence']>) {
  const o = ev.object; const out: { ok: boolean; label: string; text: string; at?: string }[] = [];
  for (const r of e.event ?? []) {
    const m = (ev.events ?? []).filter((x: any) => x.reason === r);
    out.push(m.length ? { ok: true, label: `Event ${r}`, text: m.at(-1).message, at: m.at(-1).last ?? m.at(-1).first } : { ok: false, label: `Event ${r}`, text: '없음 — 이벤트 보존 기간(기본 1시간)이 지났거나 해당 단계가 생략됨(예: 이미지가 이미 있음)' });
  }
  if (e.condition) {
    const c = (o.status?.conditions ?? []).find((x: any) => x.type === e.condition);
    out.push(c ? { ok: c.status === 'True', label: `조건 ${e.condition}`, text: `status=${c.status}${c.reason ? ` (${c.reason})` : ''}`, at: c.lastTransitionTime } : { ok: false, label: `조건 ${e.condition}`, text: '이 Pod/버전에는 없는 조건' });
  }
  if (e.field === 'nodeName') out.push({ ok: !!o.spec?.nodeName, label: 'spec.nodeName', text: o.spec?.nodeName ?? '비어 있음 (아직 스케줄되지 않음)' });
  if (e.field === 'podIP') out.push({ ok: !!o.status?.podIP, label: 'status.podIP', text: o.status?.podIP ?? '없음' });
  if (e.field === 'ownerReferences') out.push({ ok: !!o.metadata?.ownerReferences?.length, label: 'ownerReferences', text: (o.metadata?.ownerReferences ?? []).map((r: any) => `${r.kind}/${r.name}`).join(', ') || '없음 (직접 만든 Pod)', at: o.metadata?.creationTimestamp });
  return out;
}
