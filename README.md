# Skyforge

Third-person aerial hero prototype in the browser (Step 1: scaffold + flight).

## Stack

- Vite + TypeScript (strict)
- Three.js rendering
- Rapier 3D physics (`@dimforge/rapier3d-compat`)

## Scripts

```bash
npm install
npm run dev      # local playtest
npm run typecheck
npm run build
npm run preview
```

Click the canvas to capture the mouse. **Esc** releases pointer lock.

### Controls

| Input | Action |
|-------|--------|
| WASD | Move (relative to camera) |
| Space / C | Ascend / descend |
| Shift | Boost |
| Q | Dodge (short dash, 1s cooldown) |
| Mouse | Orbit camera |
| Esc | Unlock mouse |