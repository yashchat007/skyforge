import type { MissionDef } from './types';

export const MISSION_M01: MissionDef = {
  id: 'm01',
  title: 'MISSION 01: Destroy 5 drones',
  briefing:
    'Hostile drones over the test range. Clear the first wave, then finish the rest before they overwhelm your suit.',
  objectives: [{ type: 'destroy', target: 'drone', count: 5 }],
  failConditions: [{ type: 'playerDeath' }],
};

export function getDefaultMission(): MissionDef {
  return MISSION_M01;
}