import { dailyIcon, weatherIcon, weatherName } from './weather-icons.js';
import { setupLocationPicker } from './location-picker.js';
import { setupQweatherSettings } from './qweather-settings.js';

const element = id => document.getElementById(id);
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const localDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});
const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const maximumDays = 30;
const degrees = value => Number.isFinite(value) ? `${value}°C` : '—';
const solarNames = { sunrise: '日出', sunset: '日落' };
const paragraph = (className, text) => {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
};

function nightAt(time, sunTimes) {
  const boundary = sunTimes.findLast(event => event.time <= time);
  if (boundary) return boundary.kind === 'sunset';
  return sunTimes[0]?.kind === 'sunrise';
}

function timeline({ hours, sunTimes, pastHours = [] }, reading) {
  const now = Date.now();
  const upcoming = hours.map(row => ({ ...row, kind: 'hour', night: row.night ?? nightAt(row.time, sunTimes) }));
  const events = sunTimes.filter(event => event.time >= now && event.time <= upcoming.at(-1).time);
  const points = [...upcoming, ...events].sort((a, b) => a.time - b.time);
  if (reading?.current) {
    points.unshift({ ...reading.current, kind: 'now', time: reading.fetched,
      night: nightAt(reading.fetched, sunTimes), cached: reading.cached });
  }
  return [...pastHours.map(row => ({ ...row, kind: 'past', night: row.night ?? nightAt(row.time, sunTimes) })), ...points];
}

const hourLabel = row => row.kind === 'now' ? (row.cached ? '最近实况' : '现在') : clock.format(row.time);

function hourlyColumn(row, column) {
  const annotations = document.createElement('span');
  annotations.className = 'hour-annotation';
  const event = solarNames[row.kind];
  if (event) {
    annotations.append(weatherIcon(null, { event: row.kind }), paragraph('weather-label', event));
  } else if (row.kind === 'past') {
    column.classList.add('historical-column', 'historical-hour');
    const amount = Number.isFinite(row.precipitation) ? row.precipitation : null;
    const label = row.weather ?? (amount === null
      ? (row.temp === null ? '暂无实况' : '降水暂缺') : amount > 0 ? '有降水' : '无降水');
    const icon = row.code ? weatherIcon(row.code, row) : weatherIcon(null, { observedPrecipitation: amount });
    annotations.append(icon, paragraph('weather-label', label));
    if (amount !== null) annotations.append(paragraph('hour-precipitation', `${amount} 毫米`));
  } else if (row.temp === null) {
    annotations.append(paragraph('weather-label missing-hour', '预报暂缺'));
  } else {
    const name = row.weather ?? weatherName(row.code);
    annotations.append(weatherIcon(row.code, row), paragraph('weather-label', name));
  }
  annotations.append(paragraph('time-label', hourLabel(row)));
  column.append(annotations);
}

function dailyColumn(row, column) {
  const date = document.createElement('span');
  date.className = 'day-annotation';
  const dateText = row.date.slice(5).replace('-', '/');
  date.append(paragraph('day-date', dateText), paragraph('day-name', row.weekday));
  if (row.code) date.append(weatherIcon(dailyIcon(row)));
  else if (row.past) date.append(paragraph('weather-label', row.weather ?? (row.source ? '实况' : '暂无记录')));
  if (row.past) column.classList.add('historical-column');
  column.append(date);
}

function forecastStrip(view, rows, config) {
  const detail = element(config.detail);
  const track = document.createElement('div');
  track.className = 'strip-track';
  track.style.setProperty('--count', rows.length);
  const canvas = document.createElement('canvas');
  canvas.className = 'curve';
  canvas.setAttribute('aria-hidden', 'true');
  track.append(canvas);
  view.replaceChildren(track);

  function createColumn(row, i) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'forecast-column';
    button.setAttribute('aria-label', config.summary(row));
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => select(i));
    config.fill(row, button);
    const temperatures = config.series.map(({ key, name }) => {
      if (!Number.isFinite(row[key])) return null;
      const marker = paragraph(`value ${name}`, degrees(row[key]));
      marker.setAttribute('aria-hidden', 'true');
      button.append(marker);
      return marker;
    });
    track.append(button);
    return { button, temperatures };
  }

  const columns = rows.map(createColumn);
  let active;
  function select(index, focus = false) {
    if (active !== undefined) columns[active].button.setAttribute('aria-pressed', 'false');
    active = index;
    const button = columns[index].button;
    button.setAttribute('aria-pressed', 'true');
    detail.value = config.summary(rows[index]);
    if (focus) {
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  const initialIndex = config.initialIndex ?? 0;
  select(initialIndex);
  view.scrollLeft = columns[initialIndex].button.offsetLeft;

  function renderCurves() {
    const context = canvas.getContext('2d');
    const width = track.clientWidth;
    const height = track.clientHeight;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    context.scale(density, density);
    const values = config.series.flatMap(({ key }) => rows.map(row => row[key]).filter(Number.isFinite));
    if (!values.length) return;
    const low = Math.min(...values);
    const high = Math.max(...values);
    const slack = Math.max(0.65, (5 - high + low) / 2);
    const min = low - slack;
    const max = high + slack;
    const x = index => columns[index].button.offsetLeft + columns[index].button.offsetWidth / 2;
    const y = value => config.bottom - (value - min) / (max - min) * (config.bottom - config.top);

    config.series.forEach(({ key, color, name }, seriesIndex) => {
      context.lineWidth = 2.7;
      const gradient = context.createLinearGradient(0, config.top, 0, config.bottom);
      gradient.addColorStop(0, color);
      gradient.addColorStop(1, name === 'hour-value' ? '#85caff' : color);
      context.strokeStyle = gradient;
      context.beginPath();
      let previous;
      rows.forEach((row, index) => {
        const value = row[key];
        if (!Number.isFinite(value)) {
          if (!solarNames[row.kind]) previous = undefined;
          return;
        }
        const point = [x(index), y(value)];
        if (!previous) context.moveTo(...point);
        else {
          const middle = (previous[0] + point[0]) / 2;
          context.bezierCurveTo(middle, previous[1], middle, point[1], ...point);
        }
        const mark = columns[index].temperatures[seriesIndex];
        mark.style.setProperty('--y', `${point[1]}px`);
        previous = point;
      });
      context.stroke();
    });
  }

  const navigation = config.navigation;
  const extension = config.extension;
  let loading = false;
  let failed = false;
  let lastLeft = view.scrollLeft;
  const futureCount = () => rows.length - initialIndex;
  const hasMore = () => extension && futureCount() < maximumDays;
  const remaining = () => view.scrollWidth - view.clientWidth - view.scrollLeft;
  const pageDistance = () => view.clientWidth * .78;

  async function extend(retry = false) {
    if (!hasMore() || loading || (failed && !retry)) return;
    loading = true;
    failed = false;
    extension.status.textContent = '正在加载后续日期…';
    scrollState();
    try {
      const more = (await extension.load(futureCount())).filter(row => row.date > rows.at(-1).date);
      const start = rows.length;
      rows.push(...more);
      columns.push(...more.map((row, index) => createColumn(row, start + index)));
      track.style.setProperty('--count', rows.length);
      extension.title.textContent = `未来 ${futureCount()} 天`;
      extension.status.textContent = rows.some(row => row.trend) ? '中长期趋势供参考' : '';
      renderCurves();
    } catch {
      failed = true;
      extension.status.textContent = '后续预报暂不可用，可点击右箭头重试';
    } finally {
      loading = false;
      scrollState();
    }
  }

  function scrollState() {
    if (navigation) {
      navigation[0].disabled = view.scrollLeft < 2;
      navigation[1].disabled = remaining() <= 2 && (!hasMore() || loading);
      const left = view.scrollLeft;
      const right = left + view.clientWidth;
      const selected = columns[active].button;
      if (selected.offsetLeft + selected.offsetWidth <= left || selected.offsetLeft >= right) {
        const next = columns.findIndex(({ button }) => button.offsetLeft + button.offsetWidth / 2 >= left);
        if (next >= 0) select(next);
      }
    }
  }
  new ResizeObserver(() => { renderCurves(); scrollState(); }).observe(track);
  view.addEventListener('scroll', () => {
    const advancing = view.scrollLeft > lastLeft;
    lastLeft = view.scrollLeft;
    scrollState();
    if (advancing && remaining() <= view.clientWidth * .28) void extend();
  }, { passive: true });
  navigation?.[0].addEventListener('click', () => view.scrollBy({ left: -pageDistance(), behavior: 'smooth' }));
  navigation?.[1].addEventListener('click', async () => {
    if (remaining() <= 2) await extend(true);
    view.scrollBy({ left: pageDistance(), behavior: 'smooth' });
  });
  config.reset?.addEventListener('click', () => {
    select(initialIndex);
    view.scrollTo({ left: columns[initialIndex].button.offsetLeft, behavior: 'instant' });
    scrollState();
  });
  view.addEventListener('keydown', async event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.key === 'ArrowLeft' ? -1 : 1;
    const index = active + step;
    if (index >= rows.length) await extend(true);
    select(Math.min(rows.length - 1, Math.max(0, index)), true);
  });
  if (extension) {
    view.addEventListener('wheel', event => {
      if (event.deltaX > 0 && remaining() <= 2) void extend();
    }, { passive: true });
  }

  let drag;
  let moved = false;
  view.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse' || event.button !== 0 ||
        (view.scrollWidth <= view.clientWidth && !hasMore())) return;
    drag = { id: event.pointerId, start: event.clientX, left: view.scrollLeft };
    moved = false;
  });
  view.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId || !event.buttons) return;
    const distance = event.clientX - drag.start;
    if (!moved && Math.abs(distance) < 6) return;
    if (!moved) view.setPointerCapture(event.pointerId);
    moved = true;
    view.scrollLeft = drag.left - distance;
    if (distance < 0 && remaining() <= 2) void extend();
  });
  view.addEventListener('pointerup', () => { drag = undefined; });
  view.addEventListener('pointercancel', () => { drag = undefined; });
  view.addEventListener('click', event => {
    if (moved) { event.stopPropagation(); moved = false; }
  }, true);

  function refresh(next) {
    if (extension && rows[0].date === next[0].date) {
      next = [...next, ...rows.filter(row => row.date > next.at(-1).date)];
    }
    if (JSON.stringify(rows) === JSON.stringify(next)) return;
    const identity = row => row.kind === 'now' ? 'now' : row.time ?? row.date;
    const selected = identity(rows[active]);
    const focused = document.activeElement === columns[active].button;
    const left = view.scrollLeft;
    const followInitial = active === initialIndex &&
      Math.abs(left - columns[initialIndex].button.offsetLeft) < 2 && !focused;
    for (const { button } of columns) button.remove();
    rows = next;
    columns.splice(0, columns.length, ...rows.map(createColumn));
    track.style.setProperty('--count', rows.length);
    active = undefined;
    select(followInitial ? initialIndex : Math.max(0, rows.findIndex(row => identity(row) === selected)));
    if (focused) columns[active].button.focus({ preventScroll: true });
    view.scrollLeft = left;
    if (extension) extension.title.textContent = `未来 ${futureCount()} 天`;
    renderCurves();
    scrollState();
  }
  return { refresh };
}

function hourSummary(row) {
  if (solarNames[row.kind]) return `${clock.format(row.time)}  ${solarNames[row.kind]}`;
  const time = hourLabel(row);
  if (row.kind === 'past') {
    const stamp = `${localDate.format(row.time).slice(5).replace('-', '/')} ${time}`;
    if (!row.source) return `${stamp} · 暂无实况`;
    const details = [stamp, degrees(row.temp)];
    if (row.weather) details.push(`${row.weather}（${clock.format(row.observedAt)} 实况）`);
    if (Number.isFinite(row.humidity)) details.push(`湿度 ${row.humidity}%`);
    if (Number.isFinite(row.precipitation)) details.push(`降水 ${row.precipitation} 毫米`);
    if (row.wind) details.push(row.wind);
    return [...details, '历史实况'].join(' · ');
  }
  if (row.temp === null) return `${time}  暂无逐小时预报`;
  const humidity = row.humidity === null || row.humidity === undefined ? ''
    : ` · 湿度 ${String(row.humidity).replace('%', '')}%`;
  const wind = row.wind ? ` · ${row.wind}` : '';
  const source = row.source ? ` · ${row.source}` : '';
  return `${time}  ${row.weather ?? weatherName(row.code)}  ${degrees(row.temp)}${humidity}${wind}${source}${row.carried ? ' · 缓存' : ''}`;
}

function daySummary(row) {
  if (row.past && !row.source) return `${row.date.slice(5).replace('-', '/')}  ${row.weekday} · 暂无记录`;
  const label = row.weather || (row.code ? weatherName(row.code) : '天气现象暂缺');
  const temperatures = Number.isFinite(row.low) || Number.isFinite(row.high)
    ? `${degrees(row.low)} 至 ${degrees(row.high)}` : '气温暂缺';
  const source = row.source ?? (row.trend ? '趋势参考' : '');
  return `${row.date.slice(5).replace('-', '/')}  ${row.weekday} · ${label} · ${temperatures}${source ? ` · ${source}` : ''}`;
}

function formatPrecipitationTime(value, now) {
  const time = clock.format(value);
  const tomorrow = localDate.format(value) !== localDate.format(now);
  return tomorrow ? `明天 ${time}` : time;
}

function precipitationText({ start, end, types }, now, through) {
  const kind = types.length === 1 && types[0] === 'rain' ? '降雨'
    : types.length === 1 && types[0] === 'snow' ? '降雪' : '降水';
  const startText = start <= now ? `当前可能有${kind}` : `预计 ${formatPrecipitationTime(start, now)} 开始${kind}`;
  const endText = end === null ? `截至 ${formatPrecipitationTime(through, now)} 尚无明确停止时间`
    : `预计 ${formatPrecipitationTime(end, now)} 左右结束`;
  return `${startText} · ${endText}`;
}

let precipitationRequest = 0;
async function loadPrecipitation(place) {
  const request = ++precipitationRequest;
  const details = element('precipitation-details');
  const source = element('precipitation-source');
  const section = element('nearby-precipitation');
  try {
    const response = await fetch('/precipitation?' + new URLSearchParams({ city: place.id }));
    if (!response.ok) throw new Error();
    const { configured, needsCoordinates, events, through, updated } = await response.json();
    if (request !== precipitationRequest) return;
    if (configured === false) { section.hidden = true; return; }
    section.hidden = false;
    if (needsCoordinates) {
      details.textContent = '此位置暂无经纬度，可在更换位置时填写。';
      source.textContent = '和风天气';
      return;
    }
    const now = Date.now();
    const active = events.filter(event => event.end === null || event.end > now);
    const lines = active.length ? active.map(event => precipitationText(event, now, through))
      : [`截至 ${formatPrecipitationTime(through, now)}，预计无降水`];
    details.replaceChildren(...lines.map(line => paragraph('precipitation-time', line)));
    source.textContent = updated === null ? '和风天气' : `和风天气 · ${clock.format(updated)} 更新`;
  } catch {
    if (request !== precipitationRequest) return;
    section.hidden = false;
    details.textContent = '分钟级降水预报暂不可用';
    source.textContent = '和风天气';
  }
}

async function load(place, snapshot) {
  let reading = snapshot.current;
  let hourly = snapshot.hourly;
  let daily = snapshot.daily;
  let history = snapshot.history ?? [];
  let hoursStrip;
  let daysStrip;
  const status = element('status');
  const dayStatus = element('days-status');

  function showCurrent() {
    const current = reading?.current;
    if (!current) return;
    const display = document.createElement('div');
    display.className = 'live-reading';
    const temperature = document.createElement('strong');
    temperature.textContent = degrees(current.temp);
    display.append(weatherIcon(current.code, { night: nightAt(Date.now(), hourly?.sunTimes ?? []) }), temperature);
    element('current').replaceChildren(display,
      paragraph('observation', `${current.weather} · ${current.time}${reading.cached ? ' · 缓存' : ''}`));
  }

  function showHours() {
    if (!hourly?.hours.length) return;
    const rows = timeline(hourly, reading);
    element('hourly').hidden = false;
    if (hoursStrip) { hoursStrip.refresh(rows); return; }
    hoursStrip = forecastStrip(element('hours-strip'), rows, {
      detail: 'hour-detail', fill: hourlyColumn, summary: hourSummary, top: 18, bottom: 76,
      initialIndex: hourly.pastHours?.length ?? 0,
      reset: element('hours-now'),
      series: [{ key: 'temp', name: 'hour-value', color: '#ffd17c' }],
      navigation: [element('hours-back'), element('hours-next')],
    });
  }

  const today = localDate.format(Date.now());
  const tomorrow = localDate.format(Date.now() + 86400000);
  const yesterday = localDate.format(Date.now() - 86400000);
  const specialDays = { [yesterday]: '昨天', [today]: '今天', [tomorrow]: '明天' };
  const withWeekday = row => ({ ...row,
    weekday: specialDays[row.date] ?? weekdays[new Date(row.date + 'T12:00:00Z').getUTCDay()] });

  function showDays() {
    const days = daily?.days;
    if (!days?.length) return;
    const first = Date.parse(days[0].date + 'T00:00:00Z');
    const past = [3, 2, 1].map(offset => {
      const date = new Date(first - offset * 86400000).toISOString().slice(0, 10);
      return { ...history.find(row => row.date === date), date, past: true };
    });
    const rows = [...past, ...days].map(withWeekday);
    element('daily').hidden = false;
    if (daysStrip) {
      daysStrip.refresh(rows);
      if (days.length >= 15 && dayStatus.textContent === '部分预报暂不可用，可点击右箭头重试') dayStatus.textContent = '';
      return;
    }
    const title = element('days-title');
    title.textContent = `未来 ${days.length} 天`;
    if (days.length < 15) dayStatus.textContent = '部分预报暂不可用，可点击右箭头重试';
    daysStrip = forecastStrip(element('days-strip'), rows, {
      detail: 'day-detail', fill: dailyColumn, summary: daySummary, top: 100, bottom: 170,
      initialIndex: past.length,
      reset: element('days-today'),
      series: [{ key: 'high', name: 'high-value', color: '#ff926b' }, { key: 'low', name: 'low-value', color: '#73bbff' }],
      navigation: [element('days-back'), element('days-next')],
      extension: {
        title, status: dayStatus,
        async load(after) {
          const response = await fetch('/forecast/days?' + new URLSearchParams({ city: place.id, date: daily.days[0].date, after }));
          if (!response.ok) throw new Error('后续日期加载失败');
          return (await response.json()).map(withWeekday);
        },
      },
    });
  }

  async function get(part) {
    const response = await fetch(`/forecast/${part}?` + new URLSearchParams({ city: place.id }));
    return response.ok ? response.json() : null;
  }

  async function refreshHours() {
    hourly = await get('hourly') ?? hourly;
    showHours();
    showCurrent();
  }

  async function refresh() {
    await Promise.allSettled([
      get('history').then(value => { history = value ?? history; showDays(); }),
      get('current').then(value => { reading = value ?? reading; showCurrent(); showHours(); }),
      refreshHours(),
      get('daily').then(value => { daily = value ?? daily; showDays(); }),
    ]);
    const unavailable = [
      !reading && '实况',
      !hourly?.hours.some(row => Number.isFinite(row.temp)) && '逐小时预报',
      !daily && '日预报',
    ].filter(Boolean);
    status.textContent = unavailable.length ? `${unavailable.join('、')}暂不可用`
      : hourly.cached || daily.cached ? '部分预报显示本地缓存。' : '';
  }

  status.textContent = snapshot.fresh ? '' : reading || hourly || daily ? '正在更新天气…' : '正在获取天气预报…';
  showCurrent();
  showHours();
  showDays();
  if (!snapshot.fresh) await refresh();
  return refresh;
}

async function start() {
  const response = await fetch('/startup');
  if (!response.ok) throw new Error('无法读取位置');
  const { location: place, snapshot } = await response.json();
  setupLocationPicker(place);
  if (!place) {
    setupQweatherSettings(false, () => {});
    element('status').textContent = '请选择城市或区县。';
    return;
  }
  element('place-name').textContent = place.label || place.name;
  element('place-region').textContent = place.region;
  if (place.longitude !== null && place.latitude !== null) {
    element('place-coordinates').textContent = `${place.longitude}°, ${place.latitude}°`;
  }
  loadPrecipitation(place);
  const loaded = load(place, snapshot);
  const interval = 5 * 60 * 1000;
  let lastRefresh = Date.now();
  function refreshVisible() {
    if (document.hidden || Date.now() - lastRefresh < interval) return;
    lastRefresh = Date.now();
    void loadPrecipitation(place);
    void loaded.then(refresh => refresh()).catch(() => {});
  }
  document.addEventListener('visibilitychange', refreshVisible);
  setInterval(refreshVisible, interval);
  setupQweatherSettings(true, () => {
    void loadPrecipitation(place);
    void loaded.then(refreshHours => refreshHours()).catch(() => {});
  });
  await loaded;
}

start().catch(error => { element('status').textContent = `暂时无法获取预报。 ${error.message}`; });
