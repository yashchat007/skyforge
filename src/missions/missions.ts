import type { MissionDef } from './types';

export const MISSION_M01: MissionDef = {
  id: 'm01',
  title: 'First Flight',
  briefing:
    'Hostile drones over the test range. Take them down.',
  objectives: [{ type: 'destroy', target: 'drone', count: 5 }],
  failConditions: [{ type: 'playerDeath' }],
};

export function getDefaultMission(): MissionDef {
  return MISSION_M01;
}