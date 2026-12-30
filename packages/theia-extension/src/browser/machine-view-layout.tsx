import * as React from 'react';

interface Props {
  selector: React.ReactNode;
  controls: React.ReactNode;
  children: React.ReactNode;
  fps?: number;
  details: React.ReactNode;
  screenRef?: React.Ref<HTMLDivElement>;
  screenClass?: string;
  screenAspectRatio?: string;
  onMouseDown?: React.MouseEventHandler<HTMLDivElement>;
}

export function MachineViewLayout(props: Props): React.ReactElement {
  return (
    <div className="cc-machine-profile" style={styles.container}>
      <div style={styles.header}>
        <div style={styles.heading}>{props.selector}</div>
        <div style={styles.controls}>{props.controls}</div>
      </div>
      <div className={props.screenClass} style={{ ...styles.screen, aspectRatio: props.screenAspectRatio }}
        ref={props.screenRef} onMouseDown={props.onMouseDown}>
        {props.children}
      </div>
      <div style={styles.footer}>
        <span title="Displayed frame rate" style={props.fps === undefined
          ? { ...styles.frameRate, ...styles.frameRateDisabled } : styles.frameRate}>
          {props.fps === undefined ? '--' : Math.round(props.fps)} FPS
        </span>
        <span>{props.details}</span>
      </div>
    </div>
  );
}

export const machineButtonStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  boxSizing: 'border-box',
  height: 26,
  padding: '0 6px',
  margin: 0,
  gap: 4,
  whiteSpace: 'nowrap'
};

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden',
    color: 'var(--theia-foreground)',
    background: 'var(--theia-editor-background)'
  } satisfies React.CSSProperties,
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    padding: '8px 10px',
    borderBottom: '1px solid var(--theia-panel-border)'
  } satisfies React.CSSProperties,
  heading: {
    flex: '1 1 120px',
    minWidth: 0
  } satisfies React.CSSProperties,
  frameRate: {
    color: 'var(--theia-descriptionForeground)',
    fontSize: 12,
    minWidth: 46,
    whiteSpace: 'nowrap'
  } satisfies React.CSSProperties,
  frameRateDisabled: {
    color: 'var(--theia-disabledForeground)'
  } satisfies React.CSSProperties,
  controls: {
    display: 'flex',
    flex: '0 1 260px',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    minHeight: 24,
    alignItems: 'center',
    gap: 6
  } satisfies React.CSSProperties,
  screen: {
    position: 'relative',
    // Shrink for short panels, but leave spare height below the status row.
    flex: '0 1 auto',
    width: '100%',
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'flex-start',
    overflow: 'auto',
    padding: 0,
    background: 'var(--theia-editor-background)'
  } satisfies React.CSSProperties,
  footer: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 10,
    paddingInline: 10,
    flexShrink: 0,
    minHeight: 20,
    lineHeight: '20px',
    color: 'var(--theia-descriptionForeground)',
    fontSize: 11,
    textAlign: 'center'
  } satisfies React.CSSProperties,
};
