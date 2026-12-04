import * as THREE from 'three';
import type { Drone } from '../entities/Drone';
import type { FollowCamera } from '../camera/FollowCamera';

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
      });
      this.layer.appendChild(el);
      this.markers.push(el);
    }
    for (let i = alive.length; i < this.markers.length; i++) {
      this.markers[i]!.style.display = 'none';
    }

    const v = new THREE.Vector3();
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
      let x: number;
      let y: number;
      if (onScreen) {
        x = ((v.x + 1) * 0.5) * viewportWidth;
        y = ((-v.y + 1) * 0.5) * viewportHeight;
        const pad = 18;
        el.textContent = `┏┓ ${dist.toFixed(0)}m\n┗┛`;
        el.style.left = `${Math.min(viewportWidth - pad, Math.max(pad, x))}px`;
        el.style.top = `${Math.min(viewportHeight - pad, Math.max(pad, y))}px`;
      } else {
        const dx = v.x;
        const dy = v.y;
        const angle = Math.atan2(dy, dx);
        const margin = 28;
        const cx = viewportWidth * 0.5;
        const cy = viewportHeight * 0.5;
        const hw = viewportWidth * 0.5 - margin;
        const hh = viewportHeight * 0.5 - margin;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const t = Math.min(
          Math.abs(cos) > 1e-4 ? hw / Math.abs(cos) : Number.POSITIVE_INFINITY,
          Math.abs(sin) > 1e-4 ? hh / Math.abs(sin) : Number.POSITIVE_INFINITY,
        );
        x = cx + cos * t;
        y = cy + sin * t;
        const deg = (angle * 180) / Math.PI;
        el.textContent = `▶ ${dist.toFixed(0)}m`;
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
        el.style.transform = `translate(-50%, -50%) rotate(${deg + 90}deg)`;
        continue;
      }
      el.style.transform = 'translate(-50%, -50%)';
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