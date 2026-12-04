export type ObjectiveDef =
  | {
      type: 'destroy';
      target: 'drone';
      count: number;
    };

export type FailDef =
  | { type: 'playerDeath' }
  | { type: 'timeout' };

export interface MissionDef {
  id: string;
  title: string;
  briefing: string;
  objectives: ObjectiveDef[];
  failConditions: FailDef[];
  timeLimitSec?: number;
}