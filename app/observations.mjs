import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('./weather-observations/', import.meta.url));
const filename = /^(101\d{6})-(\d+)\.json$/;
const minuteMs = 60000;
const hourMs = 60 * minuteMs;
const entries = () => readdir(directory).catch(() => []);

export async function saveCondition(city, observedAt, { weather, code, night }, now) {
  if (!/^101\d{6}$/.test(city) || !Number.isFinite(observedAt) ||
      observedAt > now || observedAt < now - 2 * hourMs || !weather || !/^\d{2,3}$/.test(code)) return;
  await mkdir(directory, { recursive: true });
  const name = `${city}-${Math.floor(observedAt / minuteMs)}.json`;
  const path = join(directory, name);
  const temporary = `${path}.${process.pid}.${now}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify({ observedAt, weather, code, night }));
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
  await Promise.all((await entries()).filter(file => {
    const match = file.match(filename);
    return match && Number(match[2]) * minuteMs < now - 48 * hourMs;
  }).map(file => rm(join(directory, file), { force: true }).catch(() => {})));
}

export async function addRecordedConditions(city, hours) {
  const selected = new Map();
  const wanted = new Set(hours.map(row => row.time));
  for (const file of await entries()) {
    const match = file.match(filename);
    if (match?.[1] !== city) continue;
    const observedAt = Number(match[2]) * minuteMs;
    const hour = Math.floor(observedAt / hourMs) * hourMs;
    if (wanted.has(hour) && observedAt > (selected.get(hour)?.observedAt ?? 0)) {
      selected.set(hour, { file, observedAt });
    }
  }
  return Promise.all(hours.map(async row => {
    const recorded = selected.get(row.time);
    if (!recorded) return row;
    const reading = await readFile(join(directory, recorded.file), 'utf8').then(JSON.parse).catch(() => null);
    if (!reading?.weather || !/^\d{2,3}$/.test(reading.code) || reading.observedAt !== recorded.observedAt) return row;
    return { ...row, ...reading, source: '历史实况' };
  }));
}
