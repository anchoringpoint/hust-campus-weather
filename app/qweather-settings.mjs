import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const writer = fileURLToPath(new URL('./Write-QWeather.ps1', import.meta.url));
const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
const flags = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'];
const hostPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+qweatherapi\.com$/i;
const keyPattern = /^[A-Za-z0-9_-]{16,128}$/;
let saving = false;
let testing = false;
export let qweatherChangedAt = 0;

export async function qweatherConfig() {
  const raw = await readFile(join(root, 'qweather.json'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (raw === null) return null;
  const config = JSON.parse(raw.replace(/^\uFEFF/, ''));
  const apiHost = String(config?.apiHost ?? '').trim().toLowerCase();
  const apiKey = String(config?.apiKey ?? '').trim();
  if (!hostPattern.test(apiHost) || !keyPattern.test(apiKey)) throw new Error('已保存的和风天气配置无效');
  return { apiHost, apiKey };
}

export async function qweatherSettingsStatus() {
  const config = await qweatherConfig().catch(() => null);
  return { apiHost: config?.apiHost ?? '', configured: Boolean(config) };
}

function writeSettings(credentials) {
  return new Promise((resolve, reject) => {
    const child = spawn(powershell, [...flags, writer],
      { env, windowsHide: true, timeout: 8000, stdio: ['pipe', 'ignore', 'ignore'] });
    const failure = () => reject(new Error('无法保存和风天气配置，请确认当前 Windows 帐户有写入权限'));
    child.stdin.on('error', failure);
    child.once('error', failure);
    child.once('close', status => status === 0 ? resolve() : failure());
    child.stdin.end(JSON.stringify(credentials));
  });
}

async function validateCredentials(apiHost, apiKey) {
  const query = new URLSearchParams({ location: '101010100', lang: 'zh' });
  const response = await fetch(`https://${apiHost}/v7/weather/24h?${query}`, {
    headers: { 'X-QW-Api-Key': apiKey }, redirect: 'error', signal: AbortSignal.timeout(7000),
  }).catch(() => null);
  if (!response) throw new Error('连接和风天气超时或失败，请核对 API Host 和网络连接');
  const report = await response.json().catch(() => null);
  const status = Number(report?.error?.status ?? report?.code ?? response.status);
  if ([401, 403].includes(status)) throw new Error('和风天气拒绝访问，请核对 API Host、API Key 和项目权限');
  if (response.status === 429 || status === 429) throw new Error('和风天气请求达到额度上限，请稍后重试');
  if (!response.ok || status !== 200 || !report?.hourly?.length) {
    throw new Error('和风天气未返回可用的逐小时预报，请检查项目权限后重试');
  }
}

export async function saveQweatherSettings(input) {
  const apiHost = typeof input?.apiHost === 'string'
    ? input.apiHost.trim().replace(/^https:\/\//i, '').replace(/\/$/, '').toLowerCase() : '';
  const apiKey = typeof input?.apiKey === 'string' ? input.apiKey.trim() : '';
  if (!hostPattern.test(apiHost)) throw new Error('请输入和风天气控制台显示的 API Host');
  if (!keyPattern.test(apiKey)) throw new Error('请输入有效的和风天气 API Key');
  if (saving) throw new Error('正在验证配置，请稍候');
  saving = true;
  try {
    await validateCredentials(apiHost, apiKey);
    await writeSettings({ apiHost, apiKey });
    qweatherChangedAt = Date.now();
    return { apiHost, configured: true };
  } finally {
    saving = false;
  }
}

export async function alertAction(action) {
  if (!['preview', 'test'].includes(action)) throw new Error('无效的提醒操作');
  if (testing) throw new Error('正在处理提醒，请稍候');
  testing = true;
  try {
    const preview = action === 'preview';
    const { stdout } = await promisify(execFile)(powershell, [
      ...flags, join(root, 'RainAlert.ps1'), preview ? '-DryRun' : '-TestNotification',
    ], { env, windowsHide: true, timeout: 25000, maxBuffer: 32768 }).catch(error => ({ stdout: error.stdout ?? '' }));
    const data = JSON.parse(stdout || '{}');
    if (!preview) {
      if (data.posted !== true) throw new Error();
      return { posted: true, bannerShown: data.bannerShown === true };
    }
    if (!data.hourlyAvailable && !data.minuteAvailable) throw new Error();
    return { notification: data.notification, partial: !(data.hourlyAvailable && data.minuteAvailable) };
  } catch {
    throw new Error(action === 'preview' ? '暂时无法预览提醒，请检查所选位置和和风天气配置' : 'Windows 测试通知发送失败');
  } finally {
    testing = false;
  }
}
