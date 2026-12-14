import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPrecipitation } from './precipitation.mjs';
import { addRecordedConditions, saveCondition } from './observations.mjs';
import { coordinates, lookupCoordinates, readLocation, saveLocation, searchLocations } from './location.mjs';
import { alertAction, qweatherChangedAt, qweatherConfig, qweatherSettingsStatus, saveQweatherSettings } from './qweather-settings.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const address = '127.0.0.1';
const port = 49173;
const origin = `http://${address}:${port}`;
const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
  .filter(Boolean)
  .map(base => join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  .find(existsSync);
const profile = join(directory, 'weather-profile');
const hourMs = 3600000;
const dayMs = 86400000;
const refreshMs = 5 * 60000;
const dayBatches = new Map([[7, 15], [15, 22], [22, 30]]);
const calendarMonths = new Map();
const chinaTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const headers = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://www.weather.com.cn/',
};
const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/chart.js', ['chart.js', 'text/javascript; charset=utf-8']],
  ['/location-picker.js', ['location-picker.js', 'text/javascript; charset=utf-8']],
  ['/qweather-settings.js', ['qweather-settings.js', 'text/javascript; charset=utf-8']],
  ['/weather-icons.js', ['weather-icons.js', 'text/javascript; charset=utf-8']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ['/icon-192.png', ['icon-192.png', 'image/png']],
  ['/icon-512.png', ['icon-512.png', 'image/png']],
]);
const browserFlags = [
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-default-apps', '--disable-sync',
  '--disable-component-extensions-with-background-pages',
  '--disable-background-mode', '--disable-features=msStartupBoost,msEdgeSidebarV2',
  '--window-size=620,780',
];

async function download(url) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(4500) });
  if (!response.ok) throw new Error(`请求失败 ${response.status}`);
  return response.text();
}

function hourSlots(start, rows) {
  const points = new Map(rows.filter(point => Number.isFinite(point.temp) || point.source === '历史实况')
    .map(point => [point.time, point]));
  return Array.from({ length: 24 }, (_, index) => {
    const time = start + index * hourMs;
    return points.get(time) ?? { time, temp: null, code: null, humidity: null };
  });
}

const nextHour = now => Math.ceil(now / hourMs) * hourMs;
const forecastHours = (now, rows = []) => hourSlots(nextHour(now), rows);
const observedHours = (now, rows = []) => hourSlots(nextHour(now) - 24 * hourMs, rows);

function weatherCode(text) {
  const shapes = [
    [/冻雨/, '19'], [/雨夹雪/, '06'], [/冰雹/, '05'], [/雷/, '04'],
    [/暴雪/, '17'], [/雪/, '14'], [/暴雨/, '10'], [/雨/, '07'],
    [/多云|少云|晴间/, '01'], [/阴/, '02'], [/晴/, '00'], [/雾/, '18'],
    [/霾|尘|沙/, '53'],
  ];
  return shapes.find(([pattern]) => pattern.test(text))?.[1] ?? '99';
}

async function qweatherHours(location) {
  const credentials = await qweatherConfig();
  if (!credentials) return [];
  const point = coordinates(location.longitude, location.latitude) ?? await lookupCoordinates(location, credentials);
  if (!point) return [];
  const endpoint = new URL('/v7/weather/24h', `https://${credentials.apiHost}`);
  endpoint.search = new URLSearchParams({ location: `${point.longitude},${point.latitude}`, lang: 'zh' });
  const response = await fetch(endpoint, {
    headers: { 'X-QW-Api-Key': credentials.apiKey }, redirect: 'error', signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) return [];
  const report = await response.json();
  if (String(report?.code) !== '200' || !Array.isArray(report.hourly)) return [];
  return report.hourly.filter(row => /^-?\d+(?:\.\d+)?$/.test(row.temp) && typeof row.text === 'string')
    .map(row => ({
      time: Date.parse(row.fxTime), temp: Number(row.temp), weather: row.text, code: weatherCode(row.text),
      humidity: /^\d{1,3}$/.test(row.humidity) && Number(row.humidity) <= 100 ? Number(row.humidity) : null,
      source: '和风天气', night: /^15\d$/.test(row.icon) ? true : undefined,
    }));
}

function parseHours(html, now) {
  const encoded = html.match(/var\s+hour3data\s*=\s*(\[\[.*?\]\]);/s)?.[1];
  if (!encoded) throw new Error('缺少逐小时预报');
  const hours = JSON.parse(encoded).flat()
    .filter(({ jf, jb }) => /^\d{10}$/.test(jf) && /^-?\d+(?:\.\d+)?$/.test(jb))
    .map(({ jf, jb, ja, je }) => ({
      time: Date.parse(`${jf.slice(0, 4)}-${jf.slice(4, 6)}-${jf.slice(6, 8)}T${jf.slice(8)}:00:00+08:00`),
      temp: Number(jb), code: ja, humidity: /^\d{1,3}$/.test(je) && Number(je) <= 100 ? Number(je) : null,
    }));
  return forecastHours(now, hours);
}

function parseObservations(html) {
  const encoded = html.match(/var\s+observe24h_data\s*=\s*(\{[^\r\n]+\});/)?.[1];
  if (!encoded) return [];
  const { od } = JSON.parse(encoded);
  if (!/^\d{12}$/.test(od?.od0) || !Array.isArray(od.od2)) return [];
  const stamp = od.od0;
  const endpoint = Date.parse(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(8, 10)}:00:00+08:00`);
  if (!Number.isFinite(endpoint)) return [];

  let previousHour = Number(stamp.slice(8, 10));
  let elapsed = 0;
  const observations = [];
  for (const row of od.od2) {
    if (!/^\d{1,2}$/.test(row?.od21) || Number(row.od21) > 23) continue;
    const hour = Number(row.od21);
    elapsed += (previousHour - hour + 24) % 24;
    if (elapsed > 24) break;
    previousHour = hour;
    const temperature = calendarNumber(row.od22);
    const rain = calendarNumber(row.od26);
    const moisture = calendarNumber(row.od27);
    const temp = temperature !== null && temperature >= -100 && temperature <= 70 ? temperature : null;
    const precipitation = rain !== null && rain >= 0 && rain < 300 ? rain : null;
    const humidity = moisture !== null && moisture >= 0 && moisture <= 100 ? moisture : null;
    const wind = row.od24 && /^\d{1,2}$/.test(row.od25) && Number(row.od25) <= 18
      ? `${row.od24} ${Number(row.od25)} 级` : '';
    if (temp === null && precipitation === null && humidity === null && !wind) continue;
    observations.push({
      time: endpoint - elapsed * hourMs, temp, code: null, source: '历史实况', humidity, precipitation, wind,
    });
  }
  return observations;
}

function parseSunTimes(html, now) {
  const firstDay = chinaTime.format(now).slice(0, 10);
  const start = Date.parse(`${firstDay}T00:00:00+08:00`);
  const series = [
    ['sunup', 'sunrise'],
    ['sunset', 'sunset'],
  ];
  return series.flatMap(([key, kind]) => {
    const raw = html.match(new RegExp(`var\\s+${key}\\s*=\\s*(\\[[^\\]\\n]+\\]);`))?.[1];
    if (!raw) return [];
    return JSON.parse(raw).slice(0, 3).map((clock, index) => {
      const [hour, minute] = clock.split(':').map(Number);
      return { kind, time: start + index * 86400000 + (hour * 60 + minute) * 60000 };
    }).filter(({ time }) => Number.isFinite(time));
  }).sort((a, b) => a.time - b.time);
}

function parseDays(html, now) {
  const forecast = html.match(/id="7d"[\s\S]*?<ul class="t clearfix">([\s\S]*?)<\/ul>/)?.[1];
  if (!forecast) throw new Error('缺少 7 天预报');
  const startDate = chinaTime.format(now).slice(0, 10);
  let date = Date.parse(`${startDate}T00:00:00Z`);
  const days = [...forecast.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(([, row]) => {
    const day = Number(row.match(/<h1>\s*(\d{1,2})日/)?.[1]);
    const weather = row.match(/<p\b[^>]*class="wea"[^>]*>([^<]+)<\/p>/)?.[1].trim();
    const code = row.match(/class="png40\s+d(\d{2})"/)?.[1];
    const nightCode = row.match(/class="png40\s+n(\d{2})"/)?.[1];
    const temperatures = row.match(/<p class="tem">([\s\S]*?)<\/p>/)?.[1] ?? '';
    const high = temperatures.match(/<span>\s*(-?\d+)\s*<\/span>/)?.[1];
    const low = temperatures.match(/<i>\s*(-?\d+)\s*℃\s*<\/i>/)?.[1];
    for (let offset = 0; offset < 7 && new Date(date).getUTCDate() !== day; offset++) date += 86400000;
    if (!weather || !code || !low || new Date(date).getUTCDate() !== day) throw new Error('7 天预报格式有变');
    const result = { date: new Date(date).toISOString().slice(0, 10),
      high: high === undefined ? null : Number(high), low: Number(low), weather, code, nightCode };
    date += 86400000;
    return result;
  });
  if (days.length !== 7 || days[0].date !== startDate) throw new Error('7 天预报日期不完整');
  return days;
}

function calendarMonth(city, month) {
  const key = `${city}/${month}`;
  const existing = calendarMonths.get(key);
  if (existing && Date.now() - existing.at < 5 * 60000) return existing.rows;
  const year = month.slice(0, 4);
  const rows = download(`https://d1.weather.com.cn/calendarFromMon/${year}/${city}_${month}.html`)
    .then(script => {
      const encoded = script.match(/^\s*var\s+fc40\s*=\s*(\[[\s\S]*\])\s*;?\s*$/)?.[1];
      if (!encoded) throw new Error('日历预报格式有变');
      const entries = JSON.parse(encoded);
      return new Map(entries
        .filter(row => /^\d{8}$/.test(row.date) && row.update === 'yes')
        .map(row => [row.date, row]));
    })
    .catch(error => {
      if (calendarMonths.get(key)?.rows === rows) calendarMonths.delete(key);
      throw error;
    });
  calendarMonths.set(key, { at: Date.now(), rows });
  return rows;
}

function calendarDates(date, after, through) {
  const start = Date.parse(`${date}T00:00:00Z`);
  return Array.from({ length: through - after }, (_, index) =>
    new Date(start + (after + index) * dayMs).toISOString().slice(0, 10));
}

const monthOf = date => date.slice(0, 7).replace('-', '');
const calendarNumber = value => typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : null;

async function calendarDays(city, date, after, through) {
  const dates = calendarDates(date, after, through);
  const months = [...new Set(dates.map(monthOf))];
  const calendars = new Map(await Promise.all(months.map(async month => [month, await calendarMonth(city, month)])));
  const code = value => typeof value === 'string' && /^\d{2,3}$/.test(value) ? value : null;
  const days = dates.map(day => {
    const entry = calendars.get(monthOf(day)).get(day.replaceAll('-', ''));
    const row = /^d(?:7|15|40)(?:\s|$)/.test(entry?.cla) ? entry : null;
    return {
      date: day, high: calendarNumber(row?.max), low: calendarNumber(row?.min),
      weather: row?.w1 || null, code: code(row?.c1), nightCode: code(row?.c2),
      trend: typeof row?.cla === 'string' && row.cla.startsWith('d40'),
    };
  });
  if (!days.some(day => day.high !== null || day.low !== null || day.code !== null)) {
    throw new Error('后续日期的预报暂不可用');
  }
  return days;
}

function savedHistory(today, stored) {
  const saved = new Map();
  const days = Array.isArray(stored?.days) ? stored.days : [];
  const history = Array.isArray(stored?.history) ? stored.history : [];
  for (const row of [...days, ...history]) {
    if (!Number.isFinite(row.high) && !Number.isFinite(row.low) && !row.weather && !row.code) continue;
    saved.set(row.date, { ...row, trend: false, source: row.source ?? '留存预报' });
  }
  return calendarDates(today, -3, 0).map(date =>
    saved.get(date) ?? { date, high: null, low: null, weather: null, code: null });
}

async function updateHistory(city, cached) {
  const months = [...new Set(cached.map(row => monthOf(row.date)))];
  const calendars = new Map(await Promise.all(months.map(async month =>
    [month, await calendarMonth(city, month).catch(() => null)])));
  return cached.map(old => {
    const row = calendars.get(monthOf(old.date))?.get(old.date.replaceAll('-', ''));
    if (row?.cla !== 'obs') return old;
    const temperature = value => {
      const number = calendarNumber(value);
      return number !== null && number >= -100 && number <= 70 ? number : null;
    };
    const high = temperature(row.maxobs);
    const low = temperature(row.minobs);
    const rain = calendarNumber(row.rainobs);
    const precipitation = rain !== null && rain >= 0 && rain < 2000 ? rain : null;
    if (high === null && low === null && precipitation === null) return old;
    return { date: old.date, high, low, code: null, source: '历史实况',
      weather: precipitation === null ? null : precipitation > 0 ? '有降水' : '无降水' };
  });
}

async function moreDays(city, parameters, now) {
  const date = parameters.get('date');
  const after = Number(parameters.get('after'));
  const through = dayBatches.get(after);
  const accepted = [now, now - dayMs].map(value => chinaTime.format(value).slice(0, 10));
  return through && accepted.includes(date) ? calendarDays(city, date, after, through) : null;
}

function forecastKey(location) {
  return [location.id, location.longitude, location.latitude].join(':');
}

async function readSnapshot(location, now) {
  const path = join(directory, `forecast-${location.id}.json`);
  const stored = await readFile(path, 'utf8').then(JSON.parse).catch(() => null);
  const today = chinaTime.format(now).slice(0, 10);
  if (![3, 4].includes(stored?.version) || !Number.isFinite(stored.fetched)) return { history: savedHistory(today) };
  const currentAt = stored.currentAt ?? stored.fetched;
  const daysAt = stored.daysAt ?? stored.fetched;
  const hourlyAt = stored.hourlyAt ?? stored.fetched;
  const points = (Array.isArray(stored.hours) ? stored.hours : []).filter(row =>
    now - (row.issuedAt ?? hourlyAt) <= 6 * hourMs &&
    (row.source !== '和风天气' || stored.locationKey === forecastKey(location)));
  const hours = forecastHours(now, points);
  const pastHours = await addRecordedConditions(location.id,
    observedHours(now, Array.isArray(stored.pastHours) ? stored.pastHours : []));
  return {
    history: savedHistory(today, stored),
    current: now - currentAt <= hourMs && Number.isFinite(stored.current?.temp)
      ? { current: stored.current, fetched: currentAt, cached: true } : null,
    hourly: hours.some(row => row.temp !== null) || pastHours.some(row => row.source)
      ? { hours, pastHours, sunTimes: stored.sunTimes ?? [], fetched: hourlyAt, cached: true } : null,
    daily: now - daysAt <= dayMs && Array.isArray(stored.days) && stored.days[0]?.date === today
      ? { days: stored.days, fetched: daysAt, cached: true } : null,
    fresh: stored.version === 4 && stored.history?.length === 3 && stored.pastHours?.length === 24 &&
      stored.days?.[0]?.date === today &&
      stored.fetched >= qweatherChangedAt && now - stored.fetched < refreshMs &&
      stored.hours?.[0]?.time === hours[0].time &&
      [currentAt, hourlyAt, daysAt].every(at => now - at < refreshMs),
  };
}

async function updateHourly(location, now, cached) {
  const page = download(`https://www.weather.com.cn/weather1dn/${location.id}.shtml`);
  const observations = page.then(parseObservations).catch(() => []);
  const primary = await page
    .then(html => ({ hours: parseHours(html, now), sunTimes: parseSunTimes(html, now) }))
    .catch(() => null);
  const reference = !primary || primary.hours.some(row => row.temp === null)
    ? await qweatherHours(location).catch(() => []) : [];
  const previous = (cached?.hours ?? []).map(row => ({
    ...row, issuedAt: row.issuedAt ?? cached.fetched, carried: true,
  }));
  const hours = forecastHours(now, [...previous, ...reference, ...(primary?.hours ?? [])]);
  const pastHours = await addRecordedConditions(location.id,
    observedHours(now, [...(cached?.pastHours ?? []), ...await observations]));
  if (!primary && !reference.length && cached) return { ...cached, hours, pastHours };
  return { hours, pastHours, sunTimes: primary?.sunTimes?.length ? primary.sunTimes : cached?.sunTimes ?? [],
    fetched: now, cached: false };
}

async function updateDaily(city, now, cached) {
  const today = chinaTime.format(now).slice(0, 10);
  const days = await calendarDays(city, today, 0, 15).catch(() =>
    download(`https://www.weather.com.cn/weather/${city}.shtml`).then(html => parseDays(html, now)));
  if (days.length < (cached?.days.length ?? 0)) return cached;
  return { days, fetched: now, cached: false };
}

async function updateCurrent(city, now) {
  const stamp = Math.floor(now / 60000);
  const raw = await download(`https://d1.weather.com.cn/sk_2d/${city}.html?_=${stamp}`);
  const value = JSON.parse(raw.slice(raw.indexOf('{')));
  if (value.city !== city || !/^-?\d+(?:\.\d+)?$/.test(value.temp)) throw new Error('实况数据无效');
  const current = { temp: Number(value.temp), weather: value.weather, code: value.weathercode.slice(1),
    time: value.time, humidity: value.SD, wind: [value.WD, value.WS].join(' ') };
  if (/^\d{2}:\d{2}$/.test(value.time)) {
    let observedAt = Date.parse(`${chinaTime.format(now).slice(0, 10)}T${value.time}:00+08:00`);
    if (observedAt > now) observedAt -= dayMs;
    const date = value.date?.match(/^(\d{1,2})月(\d{1,2})日/);
    if (date) {
      const monthDay = date.slice(1).map(part => part.padStart(2, '0')).join('-');
      if (Number.isFinite(observedAt) && chinaTime.format(observedAt).slice(5, 10) === monthDay) {
        await saveCondition(city, observedAt, { ...current, night: value.weathercode.startsWith('n') }, now).catch(() => {});
      }
    }
  }
  return { current, fetched: now, cached: false };
}

const pending = new Map();
function forecastRun(location) {
  const city = location.id;
  const key = forecastKey(location);
  const revision = qweatherChangedAt;
  const runKey = `${key}:${revision}`;
  if (pending.has(runKey)) return pending.get(runKey);
  const now = Date.now();
  const previous = readSnapshot(location, now);
  const part = (name, refresh) => previous.then(async snapshot => {
    const cached = snapshot[name];
    if (snapshot.fresh && cached) return { ...cached, cached: false };
    return refresh(cached).catch(() => cached ?? null);
  });
  const current = part('current', () => updateCurrent(city, now));
  const hourly = part('hourly', cached => updateHourly(location, now, cached));
  const daily = part('daily', cached => updateDaily(city, now, cached));
  const history = previous.then(snapshot => snapshot.fresh ? snapshot.history : updateHistory(city, snapshot.history));
  const complete = Promise.all([current, hourly, daily, history]).then(async ([reading, timeline, outlook, past]) => {
    const forecast = { version: 4, locationKey: key, fetched: now, current: reading?.current ?? null,
      hours: timeline?.hours ?? forecastHours(now), pastHours: timeline?.pastHours ?? observedHours(now),
      sunTimes: timeline?.sunTimes ?? [], days: outlook?.days ?? [], history: past,
      currentAt: reading?.fetched ?? 0, hourlyAt: timeline?.fetched ?? 0, daysAt: outlook?.fetched ?? 0 };
    if (!(await previous).fresh && revision === qweatherChangedAt &&
        (reading || outlook || past.some(row => row.source) || forecast.hours.some(row => row.temp !== null) ||
          forecast.pastHours.some(row => row.source))) {
      const path = join(directory, `forecast-${city}.json`);
      const temporary = `${path}.${process.pid}.${now}.tmp`;
      await writeFile(temporary, JSON.stringify(forecast))
        .then(() => rename(temporary, path))
        .catch(() => rm(temporary, { force: true }).catch(() => {}));
    }
    return forecast;
  }).finally(() => pending.delete(runKey));
  const run = { current, hourly, daily, history, complete };
  pending.set(runKey, run);
  return run;
}

const mode = process.argv[2];
if (mode === '--record-current') {
  const location = await readLocation().catch(() => null);
  if (location) await updateCurrent(location.id, Date.now()).catch(() => {});
  process.exit(0);
}
if (mode === '--data') {
  const location = await readLocation();
  if (!location) throw new Error('请先选择位置');
  console.log(JSON.stringify(await forecastRun(location).complete));
  process.exit(0);
}

const forecastParts = new Map([
  ['/forecast', 'complete'], ['/forecast/current', 'current'],
  ['/forecast/hourly', 'hourly'], ['/forecast/daily', 'daily'], ['/forecast/history', 'history'],
]);
function sendJson(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function jsonInput(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4096) throw new Error('请求过大');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('请求格式无效');
  }
}

const writeRoutes = new Map([
  ['/location', saveLocation], ['/settings/qweather', saveQweatherSettings],
  ['/settings/qweather/alert', input => alertAction(input?.action)],
]);

const server = createServer(async (request, response) => {
  if (request.headers.host !== `${address}:${port}`) {
    response.writeHead(400).end();
    return;
  }
  try {
    const { pathname, searchParams } = new URL(request.url, origin);
    if (writeRoutes.has(pathname) && request.method === 'POST') {
      if (request.headers.origin !== origin || request.headers['content-type'] !== 'application/json') {
        return sendJson(response, 403, { error: '请从天气小窗操作' });
      }
      return sendJson(response, 200, await writeRoutes.get(pathname)(await jsonInput(request)));
    }
    if (request.method !== 'GET') return response.writeHead(405).end();
    if (pathname === '/locations') {
      return sendJson(response, 200, await searchLocations(searchParams.get('q')?.trim()));
    }
    if (pathname === '/location') return sendJson(response, 200, await readLocation());
    if (pathname === '/settings/qweather') return sendJson(response, 200, await qweatherSettingsStatus());
    if (pathname === '/startup') {
      const location = await readLocation();
      return sendJson(response, 200, { location, snapshot: location ? await readSnapshot(location, Date.now()) : {} });
    }
    if (forecastParts.has(pathname) || pathname === '/forecast/days' || pathname === '/precipitation') {
      const location = await readLocation();
      if (!location) return sendJson(response, 409, { error: '请先选择位置' });
      if (searchParams.has('city') && searchParams.get('city') !== location.id) {
        return sendJson(response, 409, { error: '位置已切换，请重新打开预报' });
      }
      if (pathname === '/forecast/days') {
        const days = await moreDays(location.id, searchParams, Date.now());
        return sendJson(response, days ? 200 : 400, days ?? { error: '预报日期暂不可用' });
      }
      if (pathname === '/precipitation') return sendJson(response, 200, await getPrecipitation(location));
      return sendJson(response, 200, await forecastRun(location)[forecastParts.get(pathname)]);
    }
    const route = routes.get(pathname);
    if (!route) return response.writeHead(404).end();
    const [file, type] = route;
    response.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'" });
    response.end(await readFile(join(directory, file)));
  } catch (error) {
    if (response.headersSent) return response.end();
    const message = request.url.startsWith('/precipitation') ? '和风天气分钟预报暂不可用' : error.message;
    return sendJson(response, 503, { error: message });
  }
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE') process.exit(0);
  throw error;
});
server.listen(port, address, async () => {
  if (mode === '--serve') return;
  if (!edge) {
    console.error('找不到 Microsoft Edge');
    process.exit(1);
  }
  const browser = spawn(edge, [...browserFlags, `--app=${origin}/`], { stdio: 'ignore' });
  browser.once('error', () => process.exit(1));
  browser.once('exit', code => process.exit(code ?? 0));
  void readLocation().then(location => location && forecastRun(location).complete).catch(() => {});
});
