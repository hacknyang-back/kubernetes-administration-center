// One interface for every interactive lesson engine, so the player and the tests treat them alike.
import { createSim, act, tick, type Preset } from './sim.ts';
import { createNetpolLab, netpolAct } from './netpol-lab.ts';
import { createRbacLab, rbacAct } from './rbac.ts';
import { createStorage, storageAct, storageTick } from './storage-sim.ts';
import type { EngineId } from './lessons.ts';

export type Engine = { init: (p: Preset) => any; act: (st: any, a: any) => any; tick?: (st: any) => any };
export const ENGINES: Record<EngineId, Engine> = {
  cluster: { init: createSim, act, tick },
  netpol: { init: createNetpolLab, act: netpolAct },
  rbac: { init: createRbacLab, act: rbacAct },
  storage: { init: createStorage, act: storageAct, tick: storageTick },
};
