import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchStation, windowsPosition } from './automatic-location.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const locationPath = join(root, 'location.json');
const credentialsPath = join(root, 'qweather.json');
const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const candidates = new Map();
let saving;

const chinaWeatherHeaders = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://www.weather.com.cn/',
};
const idPattern = /^101\d{6}$/;
const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+qweatherapi\.com$/i;
const cleanName = value => typeof value === 'string' && /^[^\r\n=\[\]\u0000-\u001f]{1,80}$/.test(value);
const normalizedName = name => name.replace(/[市县区旗]$/, '');

async function readJson(path) {
  try {
    return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function coordinates(longitude, latitude) {
  const parse = input => {
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(String(input ?? '').trim())) return NaN;
    return Number(input);
  };
  const lon = parse(longitude), lat = parse(latitude);
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90
    ? { longitude: lon.toFixed(2), latitude: lat.toFixed(2) } : null;
}

export async function readLocation() {
  const stored = await readJson(locationPath);
  if (!stored) return null;
  if (!idPattern.test(stored.id) || !cleanName(stored.name)) throw new Error('已保存的位置无效');
  return {
    id: stored.id, name: stored.name,
    region: cleanName(stored.region) ? stored.region : '',
    label: cleanName(stored.label) ? stored.label : '',
    mode: stored.mode === 'automatic' ? 'automatic' : 'manual',
    ...(coordinates(stored.longitude, stored.latitude) ?? { longitude: null, latitude: null }),
  };
}

export async function qweatherConfig() {
  const stored = await readJson(credentialsPath);
  if (!stored) return null;
  const apiHost = String(stored.apiHost ?? '').trim();
  const apiKey = String(stored.apiKey ?? '').trim();
  if (!hostPattern.test(apiHost) || !/^[A-Za-z0-9_-]{16,128}$/.test(apiKey)) {
    throw new Error('和风天气凭据无效');
  }
  return { apiHost, apiKey };
}

export async function lookupCoordinates(location, credentials) {
  const query = new URLSearchParams({ location: location.id, range: 'cn', lang: 'zh' });
  const response = await fetch(`https://${credentials.apiHost}/geo/v2/city/lookup?${query}`, {
    headers: { 'X-QW-Api-Key': credentials.apiKey }, redirect: 'error', signal: AbortSignal.timeout(3500),
  });
  if (!response.ok) return null;
  const report = await response.json();
  const match = report.location?.find(row => row.id === location.id && typeof row.name === 'string' &&
    normalizedName(row.name) === normalizedName(location.name));
  return match ? coordinates(match.lon, match.lat) : null;
}

export async function searchLocations(term) {
  if (!term || term.length > 50) return [];
  const query = new URLSearchParams({ cityname: term, callback: 'success_jsonpCallback' });
  const response = await fetch(`https://toy1.weather.com.cn/search?${query}`, {
    headers: chinaWeatherHeaders, signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('城市搜索暂不可用');
  const payload = (await response.text()).match(/^\s*success_jsonpCallback\(([\s\S]*)\)\s*;?\s*$/)?.[1];
  if (!payload) throw new Error('城市搜索服务返回异常');
  const entries = JSON.parse(payload);
  const locations = new Map();
  for (const { ref } of entries) {
    const [id, , name, , parent, , , , , province] = typeof ref === 'string' ? ref.split('~') : [];
    if (!idPattern.test(id) || !cleanName(name)) continue;
    const region = [...new Set([province, parent])].filter(part => cleanName(part) && part !== name).join(' · ');
    locations.set(id, { id, name, region });
  }
  const result = [...locations.values()].slice(0, 35);
  for (const location of result) candidates.set(location.id, location);
  return result;
}

function applyLocation(location) {
  return new Promise((resolve, reject) => {
    const script = join(root, 'Apply-Location.ps1');
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
    const child = spawn(powershell, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
    ], { env, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    let message = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { message = (message + chunk).slice(0, 300); });
    child.stdin.on('error', reject);
    child.once('error', reject);
    child.once('close', status => status === 0 ? resolve() : reject(new Error(message.trim() || '无法应用所选位置')));
    child.stdin.end(JSON.stringify(location));
  });
}

async function automaticLocation(current) {
  const { longitude, latitude } = await windowsPosition();
  const point = coordinates(longitude, latitude);
  if (!point) throw new Error('Windows 返回的位置无效。');
  const station = await matchStation(longitude, latitude, current?.mode === 'automatic' ? current : null);
  if (station.id !== current?.id) {
    const listed = await searchLocations(station.name);
    if (!listed.some(option => option.id === station.id)) throw new Error('中国天气网暂无法匹配此位置，请手动选择。');
  }
  if (current?.mode === 'automatic' && station.id === current.id &&
      Math.abs(longitude - Number(current.longitude)) < 0.02 &&
      Math.abs(latitude - Number(current.latitude)) < 0.02) return current;
  return { ...station, ...point, mode: 'automatic', label: '' };
}

async function manualLocation(input, current) {
  const candidate = candidates.get(input.id) ?? (input.id === current?.id ? current : null);
  if (!candidate) throw new Error('请先搜索并选择城市或区县');
  const hasCoordinates = String(input.longitude ?? '').trim() || String(input.latitude ?? '').trim();
  let point = coordinates(input.longitude, input.latitude);
  if (hasCoordinates && !point) throw new Error('请输入有效的经度和纬度');
  if (!point && candidate.id === current?.id) point = coordinates(current.longitude, current.latitude);
  if (!point) {
    const credentials = await qweatherConfig().catch(() => null);
    if (credentials) point = await lookupCoordinates(candidate, credentials).catch(() => null);
  }
  const label = String(input.label ?? (input.id === current?.id ? current.label : '')).trim();
  if (label && !cleanName(label)) throw new Error('请输入有效的地点名称。');
  return { ...candidate, ...(point ?? { longitude: null, latitude: null }), mode: 'manual', label };
}

export function saveLocation(input) {
  if (saving) throw new Error('正在保存位置，请稍候');
  if (!input || ![undefined, 'manual', 'automatic'].includes(input.mode)) throw new Error('位置模式无效');
  saving = (async () => {
    const current = await readLocation();
    if (input.refresh === true && current?.mode !== 'automatic') return current;
    const location = input.mode === 'automatic' ? await automaticLocation(current) : await manualLocation(input, current);
    if (current && ['id', 'name', 'region', 'label', 'mode', 'longitude', 'latitude']
      .every(key => current[key] === location[key])) return current;
    await applyLocation(location);
    return location;
  })().finally(() => { saving = undefined; });
  return saving;
}
