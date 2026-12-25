import * as React from 'react';
import type { Soundboard } from '../common/sidscore-soundboard';
import type { SidScoreSubtuneInfo } from '../common/sidscore-subtunes';

export interface SoundboardControls {
  board: Soundboard;
  tunes: readonly SidScoreSubtuneInfo[];
  selected: number;
  playing: boolean;
  select(tune: number): void;
  play(solo: boolean): void;
  stop(): void;
  control(name: string, stop: boolean): void;
  reveal(name: string): void;
}

export function SoundboardView(props: SoundboardControls): React.ReactElement {
  const { board, playing } = props;
  const effects = board.catalog?.effects ?? [];
  return (
    <section className="cc-soundboard" tabIndex={0} aria-label="SIDScore soundboard"
      onKeyDown={event => {
        if (!playing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
            event.target instanceof HTMLSelectElement) return;
        const name = board.shortcut(event.key);
        if (name) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) props.control(name, false);
        }
      }}>
      <div className="cc-soundboard-row">
        <select className="theia-select" aria-label="Music tune" value={props.selected}
          onChange={event => props.select(Number(event.target.value))}>
          {props.tunes.map(t => <option key={t.number} value={t.number}>
            {t.number} · {t.title ?? t.path ?? 'Untitled'}
          </option>)}
        </select>
        <button className={playing && board.solo ? 'theia-button secondary' : 'theia-button'}
          onClick={() => props.play(false)}>Play tune</button>
        <button className={playing && board.solo ? 'theia-button' : 'theia-button secondary'}
          disabled={board.supported === false}
          onClick={() => props.play(true)}>SFX only</button>
        <button className="theia-button secondary" onClick={props.stop}>Stop</button>
        <button className="theia-button secondary" disabled={!playing || !board.active.size}
          onClick={() => props.control('', true)}>Stop all SFX</button>
      </div>
      {board.supported === false ? <p>This server lacks live SFX support. Update SIDScore to use the soundboard.</p>
        : !board.catalog ? <p>Play a tune or choose SFX only to load the pads.</p>
        : !effects.length ? <p>No effects in the loaded score.</p>
        : <>
          <div className="cc-soundboard-row">
            {[1, 2, 3].map(voice => <strong key={voice}>
              V{voice} · {Array.from(board.active).find(([, v]) => v === voice)?.[0] ?? '—'}
            </strong>)}
            <span role="status">{board.feedback}</span>
          </div>
          <div className="cc-soundboard-groups">
            {Array.from(board.groups(), ([number, group]) => (
              <div key={number}>
                <div className="cc-soundboard-title">
                  {number} · {props.tunes.find(t => t.number === number)?.title ?? 'Effects'}
                </div>
                {group.map(effect => {
                  const index = effects.indexOf(effect);
                  const assigned = board.active.get(effect.name);
                  const active = assigned !== undefined;
                  const voice = assigned ?? effect.voice;
                  return <div className="cc-soundboard-pad" key={effect.name}>
                    <button className={'theia-button' + (active ? '' : ' secondary')}
                      disabled={!playing} aria-pressed={active}
                      title={effect.name + ' · ' + effect.ticks + ' ticks · priority ' + effect.priority + ' · ' + effect.retrigger}
                      onClick={() => props.control(effect.name, false)}>
                      {index < 9 && <kbd>{index + 1}</kbd>}
                      <span className="effect-name">{effect.name}</span>
                      <small>{voice ? 'V' + voice : active ? 'Global' : 'ANY'}</small>
                    </button>
                    {active && <button className="theia-button secondary" title={'Stop ' + effect.name}
                      onClick={() => props.control(effect.name, true)}>■</button>}
                    <button className="theia-button secondary" title={'Go to ' + effect.name}
                      onClick={() => props.reveal(effect.name)}>↗</button>
                  </div>;
                })}
              </div>
            ))}
          </div>
        </>}
    </section>
  );
}
