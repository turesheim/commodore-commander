export interface SidScoreEffect {
  tune: number;
  name: string;
  voice: number;
  ticks: number;
  priority: number;
  retrigger: string;
}

export interface EffectCatalog {
  scoreId: string;
  effects: SidScoreEffect[];
}

export interface EffectState {
  scoreId: string;
  name: string;
  voice: number;
  state: string;
}

export class Soundboard {
  catalog?: EffectCatalog;
  readonly active = new Map<string, number>();
  feedback = '';
  supported?: boolean;
  solo = false;

  reset(catalog?: EffectCatalog): void {
    this.catalog = catalog;
    this.active.clear();
    this.feedback = '';
  }

  receive(event: EffectState): void {
    if (event.scoreId !== this.catalog?.scoreId) return;
    if (event.state === 'active') {
      this.active.set(event.name, event.voice);
    } else if (event.state !== 'ignored' && event.state !== 'rejected') {
      this.active.delete(event.name);
    }
    if (event.state !== 'completed' || this.feedback === event.name + ' · active') {
      this.feedback = event.name + ' · ' + event.state;
    }
  }

  groups(): Map<number, SidScoreEffect[]> {
    const groups = new Map<number, SidScoreEffect[]>();
    for (const effect of this.catalog?.effects ?? []) {
      const group = groups.get(effect.tune) ?? [];
      group.push(effect);
      groups.set(effect.tune, group);
    }
    return groups;
  }

  shortcut(key: string): string | undefined {
    if (!/^[1-9]$/.test(key)) return undefined;
    return this.catalog?.effects[Number(key) - 1]?.name;
  }
}
