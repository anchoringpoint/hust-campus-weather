import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { coordinates, lookupCoordinates } from './location.mjs';
import { qweatherChangedAt, qweatherConfig } from './qweather-settings.mjs';

const step = 5 * 60 * 1000;
const horizon = 24 * step;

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

const cached = new Map();
const pending = new Map();

async function downloadPrecipitation(location) {
  const credentials = await qweatherConfig();
  if (!credentials) return { configured: false };
  const cache = new URL(`./forecast-${location.id}-precipitation.json`, import.meta.url);
  const updated = Date.now();
  const saved = await readFile(cache, 'utf8').then(JSON.parse).catch(() => null);
  const position = [location.id, location.longitude, location.latitude].join(':');
  if (saved?.position === position && saved.at >= qweatherChangedAt && saved.at <= updated &&
      updated - saved.at < step && Array.isArray(saved.report?.minutely)) {
    return saved;
  }
  const point = coordinates(location.longitude, location.latitude) ??
    await lookupCoordinates(location, credentials).catch(() => null);
  if (!point) return { needsCoordinates: true };
  const endpoint = `https://${credentials.apiHost}/v7/minutely/5m?location=${point.longitude},${point.latitude}&lang=zh`;
  const response = await fetch(endpoint, {
    headers: { 'X-QW-Api-Key': credentials.apiKey },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('和风天气分钟预报请求失败');
  const report = await response.json();
  const at = Date.now();
  precipitationWindows(report, at);
  const item = { position, at, report: { code: report.code, updateTime: report.updateTime, minutely: report.minutely } };
  const temporary = new URL(`${cache.href}.${process.pid}.${at}.tmp`);
  await writeFile(temporary, JSON.stringify(item))
    .then(() => rename(temporary, cache))
    .catch(() => rm(temporary, { force: true }).catch(() => {}));
  return item;
}

export async function getPrecipitation(location) {
  const key = [location.id, location.longitude, location.latitude, qweatherChangedAt].join(':');
  let item = cached.get(key);
  if (!item || Date.now() - item.at >= step) {
    if (!pending.has(key)) {
      pending.set(key, downloadPrecipitation(location)
        .then(result => {
          const next = { at: Date.now(), ...result };
          cached.set(key, next);
          return next;
        })
        .finally(() => pending.delete(key)));
    }
    item = await pending.get(key);
  }
  if (item.configured === false) return { configured: false };
  if (item.needsCoordinates) return { needsCoordinates: true };
  return precipitationWindows(item.report, Date.now());
}
