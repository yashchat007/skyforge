export type DeathCallback = () => void;

export class Health {
  hp: number;
  readonly maxHp: number;
  private dead = false;
  private readonly onDeath?: DeathCallback;

  constructor(maxHp: number, onDeath?: DeathCallback) {
    this.maxHp = maxHp;
    this.hp = maxHp;
    this.onDeath = onDeath;
  }

  isDead(): boolean {
    return this.dead;
  }

  takeDamage(amount: number): boolean {
    if (this.dead || amount <= 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) {
      this.dead = true;
      this.onDeath?.();
      return true;
    }
    return false;
  }

  reset(fullHp?: number): void {
    this.dead = false;
    this.hp = fullHp ?? this.maxHp;
  }
}