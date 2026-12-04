import * as THREE from 'three';
import { config } from '../config';
import type { Drone } from '../entities/Drone';
import type { FollowCamera } from '../camera/FollowCamera';

const markerMinDist = config.drone.markerMinDistance;

type MarkerParts = {
  root: HTMLDivElement;
  label: HTMLDivElement;
  arrow: HTMLDivElement;
};

export class DroneMarkers {
  private readonly layer: HTMLElement;
  private readonly markers: MarkerParts[] = [];

  constructor() {
    const layer = document.createElement('div');
    layer.id = 'drone-markers';
    Object.assign(layer.style, {
      position: 'fixed',
      inset: '0',
      pointerEvents: 'none',
      overflow: 'hidden',
      userSelect: 'none',
    });
    document.body.appendChild(layer);
    this.layer = layer;
  }

  getMarkerCount(): number {
    let visible = 0;
    for (const m of this.markers) {
      if (m.root.style.display !== 'none') visible += 1;
    }
    return visible;
  }

  /** For playtest: marker label transforms must stay screen-aligned. */
  getLabelTransforms(): string[] {
    const out: string[] = [];
    for (const m of this.markers) {
      if (m.root.style.display === 'none') continue;
      out.push(m.label.style.transform);
    }
    return out;
  }

  private createMarker(): MarkerParts {
    const root = document.createElement('div');
    Object.assign(root.style, {
      position: 'absolute',
      transform: 'translate(-50%, -50%)',
      textAlign: 'center',
      pointerEvents: 'none',
    });
    const arrow = document.createElement('div');
    Object.assign(arrow.style, {
      font: '12px/1 sans-serif',
      color: '#ffb4b4',
      textShadow: '0 1px 3px rgba(0,0,0,0.9)',
    });
    const label = document.createElement('div');
    Object.assign(label.style, {
      font: '13px/1.15 ui-monospace, SFMono-Regular, Menlo, monospace',
      fontWeight: '600',
      color: '#ffc8c8',
      textShadow:
        '0 0 2px #000, 0 0 4px #000, 1px 1px 0 #000, -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000',
      transform: 'none',
    });
    root.append(arrow, label);
    this.layer.appendChild(root);
    const parts = { root, label, arrow };
    this.markers.push(parts);
    return parts;
  }

  update(
    drones: readonly Drone[],
    camera: FollowCamera,
    viewportWidth: number,
    viewportHeight: number,
  ): void {
    const cam = camera.camera;
    const alive = drones.filter((d) => d.isAlive());
    while (this.markers.length < alive.length) {
      this.createMarker();
    }
    for (let i = alive.length; i < this.markers.length; i++) {
      this.markers[i]!.root.style.display = 'none';
    }

    const v = new THREE.Vector3();
    const offScreen: Array<{
      parts: MarkerParts;
      angle: number;
      dist: number;
    }> = [];

    for (let i = 0; i < alive.length; i++) {
      const drone = alive[i]!;
      const parts = this.markers[i]!;
      parts.root.style.display = 'block';
      v.copy(drone.physicsPosition);
      v.y += 0.6;
      const dist = cam.position.distanceTo(v);
      v.project(cam);
      const onScreen =
        v.z > -1 &&
        v.z < 1 &&
        Math.abs(v.x) <= 1 &&
        Math.abs(v.y) <= 1;
      if (onScreen) {
        const x = ((v.x + 1) * 0.5) * viewportWidth;
        const y = ((-v.y + 1) * 0.5) * viewportHeight;
        const pad = 18;
        parts.arrow.textContent = '';
        parts.arrow.style.transform = 'none';
        parts.label.textContent =
          dist > markerMinDist ? `${dist.toFixed(0)}m` : '';
        parts.label.style.transform = 'none';
        parts.root.style.left = `${Math.min(viewportWidth - pad, Math.max(pad, x))}px`;
        parts.root.style.top = `${Math.min(viewportHeight - pad, Math.max(pad, y))}px`;
        parts.root.style.transform = 'translate(-50%, -50%)';
      } else {
        parts.label.textContent = `${dist.toFixed(0)}m`;
        parts.label.style.transform = 'none';
        const angle = Math.atan2(v.y, v.x);
        offScreen.push({ parts, angle, dist });
      }
    }

    if (offScreen.length === 0) return;

    offScreen.sort((a, b) => a.angle - b.angle);
    const cx = viewportWidth * 0.5;
    const cy = viewportHeight * 0.5;
    const ringR = Math.min(viewportWidth, viewportHeight) * 0.42;
    const fan = Math.min(Math.PI / 5, (Math.PI * 2) / Math.max(1, offScreen.length));
    const mid = (offScreen.length - 1) * 0.5;
    for (let i = 0; i < offScreen.length; i++) {
      const entry = offScreen[i]!;
      const spread = entry.angle + (i - mid) * fan;
      const x = cx + Math.cos(spread) * ringR;
      const y = cy + Math.sin(spread) * ringR;
      const deg = (entry.angle * 180) / Math.PI;
      entry.parts.arrow.textContent = '▶';
      entry.parts.arrow.style.transform = `rotate(${deg + 90}deg)`;
      entry.parts.label.style.transform = 'none';
      entry.parts.root.style.left = `${x}px`;
      entry.parts.root.style.top = `${y}px`;
      entry.parts.root.style.transform = 'translate(-50%, -50%)';
    }
  }

  setVisible(visible: boolean): void {
    this.layer.style.display = visible ? 'block' : 'none';
  }

  dispose(): void {
    this.layer.remove();
    this.markers.length = 0;
  }
}