import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const step = 5 * 60 * 1000;
const horizon = 24 * step;
const configPath = fileURLToPath(new URL('../qweather.json', import.meta.url));

export function precipitationWindows(report, now) {
  if (String(report?.code) !== '200' || !Array.isArray(report.minutely)) {
    throw new Error('和风天气分钟预报不可用');
  }
  const updated = Date.parse(report.updateTime);
  const points = new Map();
  for (const entry of report.minutely) {
    const time = Date.parse(entry?.fxTime);
    const amount = Number(entry?.precip);
    if (!Number.isFinite(time) || entry?.precip == null || !String(entry.precip).trim() ||
        !Number.isFinite(amount) || amount < 0) continue;
    points.set(time, { time, amount, type: entry.type });
  }
  const ordered = [...points.values()]
    .filter(({ time }) => time > now - step && time <= now + horizon)
    .sort((a, b) => a.time - b.time);
  if (!ordered.length || ordered[0].time > now + step) {
    throw new Error('暂时未取得覆盖当前时段的分钟预报');
  }
  const gap = ordered.findIndex((point, index) => index > 0 && point.time - ordered[index - 1].time !== step);
  const samples = gap < 0 ? ordered : ordered.slice(0, gap);
  const through = samples.at(-1).time;
  if (through <= now) throw new Error('暂时未取得未来时段的分钟预报');

  const events = [];
  let event;
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index];
    if (sample.amount > 0) {
      const type = sample.type === 'snow' ? 'snow' : sample.type === 'rain' ? 'rain' : 'precipitation';
      event ??= { start: sample.time, end: null, types: new Set() };
      event.types.add(type);
    } else if (event && samples[index + 1]?.amount === 0) {
      events.push({ ...event, end: sample.time });
      event = undefined;
    }
  }
  if (event) events.push(event);

  return {
    updated: Number.isFinite(updated) ? updated : null,
    through,
    events: events.map(({ start, end, types }) => ({ start, end, types: [...types] })),
  };
}

let cached;
let pending;

async function downloadPrecipitation() {
  const raw = await readFile(configPath, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (raw === null) return null;
  const { apiHost, apiKey } = JSON.parse(raw.replace(/^\uFEFF/, ''));
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  const host = typeof apiHost === 'string' ? apiHost.trim() : '';
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key) ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+qweatherapi\.com$/i.test(host)) {
    throw new Error('和风天气凭据无效');
  }
  const endpoint = `https://${host}/v7/minutely/5m?location=114.41,30.51&lang=zh`;
  const response = await fetch(endpoint, {
    headers: { 'X-QW-Api-Key': key },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('和风天气分钟预报请求失败');
  return response.json();
}

export async function getPrecipitation() {
  if (!cached || Date.now() - cached.at >= step) {
    pending ??= downloadPrecipitation()
      .then(report => { cached = { report, at: Date.now() }; })
      .finally(() => { pending = undefined; });
    await pending;
  }
  if (cached.report === null) return { configured: false };
  return precipitationWindows(cached.report, Date.now());
}
