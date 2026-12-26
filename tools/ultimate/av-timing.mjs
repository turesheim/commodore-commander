import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const header = 'directVideoMs,directAudioMs,monitorVideoMs,monitorAudioMs';

function stats(values) {
  const sorted = values.sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
  const worst = Math.abs(sorted[0]) > Math.abs(sorted.at(-1)) ? sorted[0] : sorted.at(-1);
  return { median, worst };
}

function summarize(rows) {
  if (rows.length < 30) throw new Error('Need at least 30 matched events per window.');
  return {
    events: rows.length,
    videoLag: stats(rows.map(([v, , mv]) => mv - v)),
    audioLag: stats(rows.map(([, a, , ma]) => ma - a)),
    directAudioMinusVideo: stats(rows.map(([v, a]) => a - v)),
    monitorAudioMinusVideo: stats(rows.map(([, , mv, ma]) => ma - mv)),
    addedSkew: stats(rows.map(([v, a, mv, ma]) => (ma - mv) - (a - v)))
  };
}

// Each row represents one manually matched event on a common capture clock.
// Never pair detections by index across independent recordings.
export function analyze(csv) {
  const [first, ...lines] = csv.trim().split(/\r?\n/);
  if (first !== header) throw new Error('Expected CSV header ' + header);
  const rows = [];
  for (const [i, line] of lines.entries()) {
    const fields = line.split(',');
    const row = fields.map(Number);
    if (fields.length !== 4 || fields.some(s => !s.trim()) ||
        row.some((value, j) => !Number.isFinite(value) || value < 0 || (i && value <= rows[i - 1][j]))) {
      throw new Error(`Expected four increasing timestamps on line ${i + 2}.`);
    }
    rows.push(row);
  }
  const elapsed = row => row[0] - rows[0][0];
  const startup = summarize(rows.filter(row => elapsed(row) < 60000));
  const afterTenMinutes = summarize(rows.filter(row => elapsed(row) >= 600000 && elapsed(row) < 660000));
  const drift = {};
  for (const metric of ['videoLag', 'audioLag', 'monitorAudioMinusVideo', 'addedSkew']) {
    drift[metric] = afterTenMinutes[metric].median - startup[metric].median;
  }
  return { units: 'ms', startup, afterTenMinutes, drift };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node tools/ultimate/av-timing.mjs events.csv');
    console.log(JSON.stringify(analyze(readFileSync(process.argv[2], 'utf8')), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
