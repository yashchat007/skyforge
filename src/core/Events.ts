export type GameEventMap = {
  droneKilled: { target: 'drone'; x: number; y: number; z: number };
  playerDied: Record<string, never>;
};

type Handler<K extends keyof GameEventMap> = (payload: GameEventMap[K]) => void;

export class Events {
  private readonly handlers = new Map<string, Set<Handler<keyof GameEventMap>>>();

  on<K extends keyof GameEventMap>(
    event: K,
    handler: Handler<K>,
  ): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as Handler<keyof GameEventMap>);
    return () => this.off(event, handler);
  }

  off<K extends keyof GameEventMap>(event: K, handler: Handler<K>): void {
    this.handlers.get(event)?.delete(handler as Handler<keyof GameEventMap>);
  }

  emit<K extends keyof GameEventMap>(event: K, payload: GameEventMap[K]): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      handler(payload);
    }
  }

  clear(): void {
    this.handlers.clear();
  }

  /** Headless / verification: count registered handlers. */
  listenerCount(): number {
    let n = 0;
    for (const set of this.handlers.values()) {
      n += set.size;
    }
    return n;
  }
}