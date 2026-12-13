import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPrecipitation } from './precipitation.mjs';
import { readLocation, saveLocation, searchLocations } from './location.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const address = '127.0.0.1';
const port = 49173;
const origin = `http://${address}:${port}`;
const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
  .filter(Boolean)
  .map(base => join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  .find(existsSync);
const profile = join(directory, 'weather-profile');
const dayMs = 86400000;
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

function hourSlots(now, forecast = []) {
  const start = Math.ceil(now / 3600000) * 3600000;
  const points = new Map(forecast.map(point => [point.time, point]));
  return Array.from({ length: 24 }, (_, index) => {
    const time = start + index * 3600000;
    return points.get(time) ?? { time, temp: null, code: null, humidity: null };
  });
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
  return hourSlots(now, hours);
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
        .filter(row => /^\d{8}$/.test(row.date) && /^d(?:7|15|40)(?:\s|$)/.test(row.cla) && row.update === 'yes')
        .map(row => [row.date, row]));
    })
    .catch(error => {
      if (calendarMonths.get(key)?.rows === rows) calendarMonths.delete(key);
      throw error;
    });
  calendarMonths.set(key, { at: Date.now(), rows });
  return rows;
}

async function calendarDays(city, date, after, through) {
  const start = Date.parse(`${date}T00:00:00Z`);
  const dates = Array.from({ length: through - after }, (_, index) =>
    new Date(start + (after + index) * dayMs).toISOString().slice(0, 10));
  const months = [...new Set(dates.map(day => day.slice(0, 7).replace('-', '')))];
  const calendars = new Map(await Promise.all(months.map(async month => [month, await calendarMonth(city, month)])));
  const number = value => typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : null;
  const code = value => typeof value === 'string' && /^\d{2,3}$/.test(value) ? value : null;
  const days = dates.map(day => {
    const key = day.replaceAll('-', '');
    const row = calendars.get(key.slice(0, 6)).get(key);
    return {
      date: day, high: number(row?.max), low: number(row?.min),
      weather: row?.w1 || null, code: code(row?.c1), nightCode: code(row?.c2),
      trend: typeof row?.cla === 'string' && row.cla.startsWith('d40'),
    };
  });
  if (!days.some(day => day.high !== null || day.low !== null || day.code !== null)) {
    throw new Error('后续日期的预报暂不可用');
  }
  return days;
}

async function moreDays(city, parameters, now) {
  const date = parameters.get('date');
  const after = Number(parameters.get('after'));
  const through = dayBatches.get(after);
  const accepted = [now, now - dayMs].map(value => chinaTime.format(value).slice(0, 10));
  return through && accepted.includes(date) ? calendarDays(city, date, after, through) : null;
}

async function updateForecast(city) {
  const now = Date.now();
  const today = chinaTime.format(now).slice(0, 10);
  const cachePath = join(directory, `forecast-${city}.json`);
  const cached = await readFile(cachePath, 'utf8').then(JSON.parse).catch(() => null);
  const valid = cached?.version === 3 && cached.hours?.length === 24 && [7, 15].includes(cached.days?.length);
  const sameHour = valid && cached.hours[0].time === Math.ceil(now / 3600000) * 3600000;
  if (sameHour && now - cached.fetched < 5 * 60000) return cached;

  const stamp = Math.floor(now / 60000);
  const [hourly, daily, realtime] = await Promise.allSettled([
    download(`https://www.weather.com.cn/weather1dn/${city}.shtml`)
      .then(html => ({ hours: parseHours(html, now), sunTimes: parseSunTimes(html, now) })),
    calendarDays(city, today, 0, 15).catch(() =>
      download(`https://www.weather.com.cn/weather/${city}.shtml`).then(html => parseDays(html, now))),
    download(`https://d1.weather.com.cn/sk_2d/${city}.html?_=${stamp}`).then(raw => {
      const current = JSON.parse(raw.slice(raw.indexOf('{')));
      if (current.city !== city) throw new Error('实况城市有误');
      return { temp: Number(current.temp), weather: current.weather, code: current.weathercode.slice(1),
        time: current.time, humidity: current.SD, wind: [current.WD, current.WS].join(' ') };
    }),
  ]);
  if (daily.status === 'fulfilled') {
    const timeline = hourly.status === 'fulfilled' ? hourly.value : { hours: hourSlots(now), sunTimes: [] };
    const forecast = { version: 3, fetched: now, ...timeline, days: daily.value,
      current: realtime.status === 'fulfilled' ? realtime.value : null };
    const temporary = `${cachePath}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(forecast));
    await rename(temporary, cachePath);
    return forecast;
  }
  if (valid) return { ...cached, stale: true };
  throw new Error([hourly, daily].filter(r => r.status === 'rejected').map(r => r.reason.message).join(' · '));
}

const mode = process.argv[2];
if (mode === '--data') {
  const location = await readLocation();
  if (!location) throw new Error('请先选择位置');
  console.log(JSON.stringify(await updateForecast(location.id)));
  process.exit(0);
}

const pending = new Map();
const forecastPaths = ['/forecast', '/forecast/days', '/precipitation'];
function sendJson(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function locationInput(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4096) throw new Error('位置请求过大');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const server = createServer(async (request, response) => {
  if (request.headers.host !== `${address}:${port}`) {
    response.writeHead(400).end();
    return;
  }
  try {
    const { pathname, searchParams } = new URL(request.url, origin);
    if (pathname === '/location' && request.method === 'POST') {
      if (request.headers.origin !== origin || request.headers['content-type'] !== 'application/json') {
        return sendJson(response, 403, { error: '不允许从其他页面修改位置' });
      }
      return sendJson(response, 200, await saveLocation(await locationInput(request)));
    }
    if (request.method !== 'GET') return response.writeHead(405).end();
    if (pathname === '/locations') {
      return sendJson(response, 200, await searchLocations(searchParams.get('q')?.trim()));
    }
    if (pathname === '/location') return sendJson(response, 200, await readLocation());
    if (forecastPaths.includes(pathname)) {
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
      if (!pending.has(location.id)) {
        pending.set(location.id, updateForecast(location.id).finally(() => pending.delete(location.id)));
      }
      return sendJson(response, 200, await pending.get(location.id));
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
});
