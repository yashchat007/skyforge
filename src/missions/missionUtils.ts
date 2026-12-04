import type { MissionDef, ObjectiveDef } from './types';

export function droneDestroyObjective(mission: MissionDef): ObjectiveDef & {
  type: 'destroy';
  target: 'drone';
  count: number;
} | null {
  for (const obj of mission.objectives) {
    if (obj.type === 'destroy' && obj.target === 'drone') {
      return obj;
    }
  }
  return null;
}

export function missionDroneSpawnCount(mission: MissionDef): number {
  const obj = droneDestroyObjective(mission);
  return obj?.count ?? 0;
}