import type { MemoryBlock, MemorySegment } from '@commodore-commander/language-support/runtime';
import * as React from 'react';

import { codicon, ReactWidget } from '@theia/core/lib/browser';
import { Message } from '@theia/core/lib/browser/widgets/widget';
import { injectable } from '@theia/core/shared/inversify';

export const KICK_ASSEMBLER_BUILD_CONSOLE_WIDGET_ID =
  'commodore-commander.kick-assembler-console';

const MAX_BUFFER_LENGTH = 200_000;

@injectable()
export class KickAssemblerBuildConsoleWidget extends ReactWidget {
  private output = '';
  private maps: { label: string; segment: MemorySegment }[] = [];
  private selected = -1;

  clearMaps(): void {
    this.maps = [];
    this.selected = -1;
  }

  addMaps(program: string, segments: MemorySegment[]): void {
    for (const segment of segments) {
      this.maps.push({ label: program + ' — ' + segment.name, segment });
    }
  }

  constructor() {
    super();
    this.id = KICK_ASSEMBLER_BUILD_CONSOLE_WIDGET_ID;
    this.title.label = 'Kick Assembler';
    this.title.caption = 'Kick Assembler Console';
    this.title.iconClass = codicon('terminal');
    this.title.closable = true;
    this.addClass('cc-kick-assembler-console');
  }

  appendOutput(chunk: string): void {
    this.output = truncateBuffer(`${this.output}${chunk}`);
    this.update();
  }

  protected override onUpdateRequest(msg: Message): void {
    super.onUpdateRequest(msg);

    const outputNode = this.node.querySelector(
      '.cc-kick-assembler-console__output'
    );
    if (outputNode instanceof HTMLElement) {
      outputNode.scrollTop = outputNode.scrollHeight;
    }
  }

  protected render(): React.ReactNode {
    return (
      <div
        style={{
          background: 'var(--cc-vic20-background, var(--theia-editor-background))',
          color: 'var(--cc-vic20-text, var(--theia-foreground))',
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          minHeight: 0
        }}
      >
        <div
          className='cc-kick-assembler-console__header'
          style={{
            background:
              'color-mix(in srgb, var(--cc-vic20-background, var(--theia-editorWidget-background)) 78%, white)',
            borderBottom: '1px solid var(--cc-vic20-highlight, var(--theia-editorGroup-border))',
            color:
              'var(--cc-vic20-label-foreground, var(--theia-descriptionForeground))',
            fontSize: '12px',
            fontWeight: 600,
            padding: '5px 12px'
          }}
        >
          {this.maps.length === 0 ? 'Kick Assembler build output' : <>
            <button className="theia-button" aria-pressed={this.selected < 0}
              onClick={() => { this.selected = -1; this.update(); }}>Build output</button>
            <button className="theia-button" aria-pressed={this.selected >= 0}
              onClick={() => { this.selected = 0; this.update(); }}>Memory map</button>
            {this.selected >= 0 && <select className="theia-select" title={this.maps[this.selected].label}
              aria-label="Program and segment" value={this.selected}
              onChange={e => { this.selected = Number(e.target.value); this.update(); }}>
              {this.maps.map(({ label }, i) => <option value={i} key={i}>{label}</option>)}
            </select>}
          </>}
        </div>
        {this.selected >= 0 ? <MemoryMap key={this.selected} segment={this.maps[this.selected].segment}/> : <pre
          className='cc-kick-assembler-console__output'
          style={{
            background:
              'color-mix(in srgb, var(--cc-vic20-background, var(--theia-editorWidget-background)) 88%, white)',
            color: 'var(--cc-vic20-text, var(--theia-editor-foreground))',
            flex: 1,
            fontFamily: 'monospace',
            fontSize: '12px',
            margin: 0,
            minHeight: 0,
            overflow: 'auto',
            padding: '10px',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word'
          }}
        >
          {this.output.length > 0 ? this.output : 'Build output will appear here.'}
        </pre>}
      </div>
    );
  }
}

function truncateBuffer(buffer: string): string {
  if (buffer.length <= MAX_BUFFER_LENGTH) {
    return buffer;
  }

  return buffer.slice(buffer.length - MAX_BUFFER_LENGTH);
}

const colors = ['#48a9df', '#ffb454', '#70c9a7', '#c896ef', '#e37887', '#91bcea'];
const address = (value: number) => '$' + value.toString(16).toUpperCase().padStart(4, '0');
const size = (block: MemoryBlock) => block.end - block.start + 1;
const range = (block: MemoryBlock) => address(block.start) + '–' + address(block.end);

function MemoryMap({ segment }: { segment: MemorySegment }): React.ReactElement {
  const [selected, select] = React.useState<MemoryBlock>();
  const rows = [
    ...segment.blocks.map((block, i) => ({ block, color: colors[i % colors.length] })),
    ...segment.gaps.map(block => ({ block, color: 'transparent' }))
  ].sort((a, b) => a.block.start - b.block.start);
  const gaps = segment.gaps.reduce((sum, gap) => sum + size(gap), 0);
  return <div className="cc-assembler-memory-map">
    <div className="cc-assembler-memory-map__overview">
      <strong>{segment.covered.toLocaleString()} bytes covered</strong>
      {' · '}{gaps.toLocaleString()} bytes in internal gaps
      {selected && <span> · {selected.name} {range(selected)} ({size(selected).toLocaleString()} bytes)</span>}
      <div style={{ position: 'relative', height: 20, margin: '5px 0 3px', background: 'var(--theia-input-background)' }}>
        {rows.map(({ block, color }, i) => <div key={i} title={block.name + ' ' + range(block)}
          onMouseEnter={() => select(block)}
          style={{ position: 'absolute', top: 0, bottom: 0, background: color,
            left: block.start / 65536 * 100 + '%', width: size(block) / 65536 * 100 + '%', minWidth: 1,
            outlineOffset: -1, outline: block === selected ? '2px solid var(--theia-focusBorder)' : undefined,
            opacity: selected && selected !== block ? 0.55 : 1 }}/>)}
      </div>
      <div className="cc-assembler-memory-map__scale">
        {[0, 0x4000, 0x8000, 0xc000, 0xffff].map((n, i) =>
          <span key={n} style={{ left: i * 25 + '%', transform: 'translateX(' + (i === 0 ? 0 : i === 4 ? -100 : -50) + '%)' }}>
            {address(n)}
          </span>)}
      </div>
    </div>
    {rows.map(({ block, color }, i) => <button key={i} aria-pressed={selected === block}
      onClick={() => select(block)} onFocus={() => select(block)}
      style={{ display: 'grid', gridTemplateColumns: '13ch 8ch minmax(0, 1fr)', columnGap: '1ch',
        width: '100%', boxSizing: 'border-box', textAlign: 'left', overflowWrap: 'anywhere',
        fontFamily: 'monospace', padding: '3px 6px', border: 'none', borderLeft: '6px solid ' + color,
        color: 'inherit', cursor: 'pointer',
        background: selected === block ? 'var(--theia-list-hoverBackground)' : 'transparent' }}>
      <span>{range(block)}</span><span>{size(block)} B</span><span>{block.name}</span>
    </button>)}
  </div>;
}
