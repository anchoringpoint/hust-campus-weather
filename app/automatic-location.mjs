import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const helper = fileURLToPath(new URL('./Locate-Windows.ps1', import.meta.url));
const catalogRevision = 'bf62f4934f9b2e8260d8a49ee0cf8eb8a948eda3';
const catalogName = 'China-City-List-latest.csv';
const catalogUrls = [
  `https://cdn.jsdelivr.net/gh/qwd/LocationList@${catalogRevision}/${catalogName}`,
  `https://api.github.com/repos/qwd/LocationList/contents/${catalogName}?ref=${catalogRevision}`,
];
const catalogPath = new URL('./auto-cities.csv', import.meta.url);
const digest = '95bdaeef4f273feb03d706a066526c61b9e2aee599b1b79c1b54aafc2279b8be';
let catalog;

const validCatalog = data => data && createHash('sha256').update(data).digest('hex') === digest;
const radians = degrees => degrees * Math.PI / 180;

async function downloadCatalog() {
  const remaining = new AbortController();
  const signal = AbortSignal.any([remaining.signal, AbortSignal.timeout(6000)]);
  try {
    return await Promise.any(catalogUrls.map(async url => {
      const response = await fetch(url, { headers: { Accept: 'application/vnd.github.raw+json' },
        redirect: 'error', signal });
      if (!response.ok) throw new Error('区县目录暂不可用');
      const data = Buffer.from(await response.arrayBuffer());
      if (!validCatalog(data)) throw new Error('区县目录校验失败');
      return data;
    }));
  } catch {
    throw new Error('区县目录暂不可用，请稍后重试或手动选择。');
  } finally {
    remaining.abort();
  }
}

function distance(fromLon, fromLat, toLon, toLat) {
  const a = Math.sin(radians(toLat - fromLat) / 2) ** 2 +
    Math.cos(radians(fromLat)) * Math.cos(radians(toLat)) * Math.sin(radians(toLon - fromLon) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

async function loadCatalog() {
  let data = await readFile(catalogPath).catch(() => null);
  if (!validCatalog(data)) {
    data = await downloadCatalog();
    await writeFile(catalogPath, data).catch(() => {});
  }
  return data.toString('utf8').split(/\r?\n/).flatMap(line => {
    const [id, , name, country, , , , province, , city, , lat, lon] =
      line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(field => field.replace(/^"|"$/g, ''));
    if (!/^101\d{6}$/.test(id) || country !== 'CN' || !name || !lat || !lon) return [];
    const region = [...new Set([province, city])].filter(Boolean).join('');
    return [{ id, name, region, lat: Number(lat), lon: Number(lon) }];
  });
}

export async function matchStation(longitude, latitude, current) {
  catalog ??= loadCatalog().catch(error => { catalog = undefined; throw error; });
  const stations = await catalog;
  const ranked = stations.map(station => ({ station, km: distance(longitude, latitude, station.lon, station.lat) }));
  const closest = ranked.reduce((best, item) => item.km < best.km ? item : best, { km: Infinity });
  if (closest.km > 120) throw new Error('附近没有可匹配的中国天气网城市，请手动选择位置。');
  const previous = ranked.find(item => item.station.id === current?.id);
  const chosen = previous && previous.km <= closest.km + 2 ? previous.station : closest.station;
  return { id: chosen.id, name: chosen.name, region: chosen.region };
}

export async function windowsPosition() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
  const { stdout } = await promisify(execFile)(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', helper,
  ], { env, windowsHide: true, timeout: 11000, maxBuffer: 4096 }).catch(() => ({ stdout: '{}' }));
  const result = JSON.parse(stdout);
  if (result.status === 'denied') throw new Error('请在 Windows 设置的“隐私和安全性 → 位置”中允许桌面应用访问位置。');
  if (result.status !== 'ok' || !Number.isFinite(result.accuracy) || result.accuracy > 5000) {
    throw new Error('未取得可用的 Wi-Fi、卫星或蜂窝定位。可开启 Wi-Fi 后重试，或手动选择。');
  }
  return result;
}
