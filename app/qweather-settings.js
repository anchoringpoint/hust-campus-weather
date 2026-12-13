const byId = id => document.getElementById(id);
const settingsPath = '/settings/qweather';

async function request(path, payload) {
  const response = await fetch(path, payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? '暂时无法操作和风天气设置');
  return result;
}

export function setupQweatherSettings(hasLocation, refresh) {
  const dialog = byId('qweather-settings');
  const host = byId('qweather-host');
  const key = byId('qweather-key');
  const state = byId('qweather-config-state');
  const status = byId('qweather-settings-status');
  const preview = byId('preview-rain-alert');
  const test = byId('test-rain-alert');
  const output = byId('rain-alert-preview');
  let configured = false;
  let busy = false;

  function controls(active) {
    busy = active;
    byId('save-qweather-settings').disabled = active;
    key.disabled = host.disabled = active;
    test.disabled = active;
    preview.disabled = active || !configured || !hasLocation;
  }

  function showConfig(config) {
    configured = config.configured;
    host.value = config.apiHost;
    key.placeholder = configured ? '已保存，输入新密钥可更换' : '请输入 API Key';
    state.textContent = configured ? '已保存 API Key。更新配置时请重新填写密钥。'
      : '填写控制台中的 API Host 和 API Key，启用分钟级降水和雨雪提醒。';
  }

  byId('open-qweather-settings').addEventListener('click', async () => {
    key.value = '';
    status.textContent = '';
    output.hidden = true;
    dialog.showModal();
    controls(true);
    try {
      showConfig(await request(settingsPath));
    } catch (error) {
      status.textContent = error.message;
    } finally {
      controls(false);
    }
  });
  byId('close-qweather-settings').addEventListener('click', () => { if (!busy) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => { key.value = ''; });

  byId('qweather-settings-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    controls(true);
    status.textContent = '正在验证和风天气连接…';
    output.hidden = true;
    try {
      showConfig(await request(settingsPath, { apiHost: host.value, apiKey: key.value }));
      key.value = '';
      status.textContent = '配置已保存，正在刷新预报。';
      void refresh();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      controls(false);
    }
  });

  async function runAlert(action) {
    if (busy) return;
    controls(true);
    output.hidden = true;
    status.textContent = action === 'preview' ? '正在读取雨雪预报…' : '正在发送测试通知…';
    try {
      const result = await request(settingsPath + '/alert', { action });
      if (action === 'preview') {
        status.textContent = result.partial ? '部分预报暂不可用。' : '';
        output.textContent = result.notification || '按当前预报和提醒状态，此刻无需弹窗。';
        output.hidden = false;
      } else {
        status.textContent = result.bannerShown ? 'Windows 已显示测试通知。' : '已提交测试通知，可在 Windows 通知中心查看。';
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      controls(false);
    }
  }
  preview.addEventListener('click', () => void runAlert('preview'));
  test.addEventListener('click', () => void runAlert('test'));
}
