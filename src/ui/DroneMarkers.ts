import * as THREE from 'three';
import { config } from '../config';
import type { Drone } from '../entities/Drone';
import type { FollowCamera } from '../camera/FollowCamera';

const markerMinDist = config.drone.markerMinDistance;

export class DroneMarkers {
  private readonly layer: HTMLElement;
  private readonly markers: HTMLDivElement[] = [];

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
      if (m.style.display !== 'none') visible += 1;
    }
    return visible;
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
      const el = document.createElement('div');
      Object.assign(el.style, {
        position: 'absolute',
        font: '11px/1 ui-monospace, SFMono-Regular, Menlo, monospace',
        color: '#ffb4b4',
        textShadow: '0 1px 3px rgba(0,0,0,0.9)',
        transform: 'translate(-50%, -50%)',
        whiteSpace: 'pre',
      });
      this.layer.appendChild(el);
      this.markers.push(el);
    }
    for (let i = alive.length; i < this.markers.length; i++) {
      this.markers[i]!.style.display = 'none';
    }

    const v = new THREE.Vector3();
    const offScreen: Array<{
      el: HTMLDivElement;
      angle: number;
      dist: number;
    }> = [];

    for (let i = 0; i < alive.length; i++) {
      const drone = alive[i]!;
      const el = this.markers[i]!;
      el.style.display = 'block';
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
        el.textContent = dist > markerMinDist ? `┏ ┓\n${dist.toFixed(0)}m\n┗ ┛` : '';
        el.style.left = `${Math.min(viewportWidth - pad, Math.max(pad, x))}px`;
        el.style.top = `${Math.min(viewportHeight - pad, Math.max(pad, y))}px`;
        el.style.transform = 'translate(-50%, -50%)';
      } else {
        const angle = Math.atan2(v.y, v.x);
        offScreen.push({ el, angle, dist });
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
      entry.el.textContent = `▶ ${entry.dist.toFixed(0)}m`;
      entry.el.style.left = `${x}px`;
      entry.el.style.top = `${y}px`;
      entry.el.style.transform = `translate(-50%, -50%) rotate(${deg + 90}deg)`;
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