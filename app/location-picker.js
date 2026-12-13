const byId = id => document.getElementById(id);

async function readResponse(response) {
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || '位置服务暂不可用');
  return value;
}

async function updateLocation(selection) {
  return readResponse(await fetch('/location', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(selection),
  }));
}

export function setupLocationPicker(current) {
  const dialog = byId('location-picker');
  const search = byId('location-search');
  const searchInput = byId('location-query');
  const results = byId('location-results');
  const status = byId('location-status');
  const summary = byId('picked-location');
  const apply = byId('apply-location');
  const longitude = byId('location-longitude');
  const latitude = byId('location-latitude');
  const label = byId('location-label');
  const modeChoices = byId('location-modes');
  const automaticMode = byId('mode-automatic');
  const useAutomatic = byId('use-automatic-location');
  const autoChecked = 'automatic-location-checked';
  let selected = current;
  let searchCounter = 0;
  let saving = false;

  function select(place) {
    selected = place;
    longitude.value = place?.id === current?.id ? (current?.longitude ?? '') : '';
    latitude.value = place?.id === current?.id ? (current?.latitude ?? '') : '';
    label.value = place?.id === current?.id ? (current?.label ?? '') : '';
    summary.textContent = place ? [place.label || place.name, place.region].filter(Boolean).join(' · ') : '请选择搜索结果';
    apply.disabled = !place;
    for (const button of results.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.city === place?.id));
    }
  }
  function showMode() {
    byId('automatic-location').hidden = !automaticMode.checked;
    byId('manual-location').hidden = automaticMode.checked;
    status.textContent = '';
  }
  const open = () => {
    dialog.showModal();
    if (automaticMode.checked) useAutomatic.focus();
    else searchInput.focus();
  };
  modeChoices.addEventListener('change', showMode);
  byId('change-location').addEventListener('click', open);
  byId('close-location').addEventListener('click', () => { if (!saving) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  search.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving) return;
    const run = ++searchCounter;
    results.replaceChildren();
    status.textContent = '正在搜索…';
    try {
      const query = new URLSearchParams({ q: searchInput.value.trim() });
      const places = await readResponse(await fetch('/locations?' + query));
      if (run !== searchCounter) return;
      status.textContent = places.length ? '' : '未找到匹配的城市或区县';
      for (const place of places) {
        const item = document.createElement('li');
        const option = document.createElement('button');
        option.type = 'button';
        option.dataset.city = place.id;
        option.setAttribute('aria-pressed', String(selected?.id === place.id));
        option.textContent = [place.name, place.region].filter(Boolean).join(' · ');
        option.addEventListener('click', () => select(place));
        item.append(option);
        results.append(item);
      }
    } catch (error) {
      if (run === searchCounter) status.textContent = error.message;
    }
  });
  async function save(selection, message) {
    if (saving) return;
    saving = true;
    apply.disabled = true;
    useAutomatic.disabled = true;
    modeChoices.disabled = true;
    status.textContent = message;
    try {
      await updateLocation(selection);
      if (selection.mode === 'automatic') sessionStorage.setItem(autoChecked, 'yes');
      else sessionStorage.removeItem(autoChecked);
      window.location.reload();
    } catch (error) {
      status.textContent = error.message;
      saving = false;
      apply.disabled = !selected;
      useAutomatic.disabled = false;
      modeChoices.disabled = false;
    }
  }
  byId('location-choice').addEventListener('submit', event => {
    event.preventDefault();
    if (!selected) return;
    void save({ mode: 'manual', id: selected.id, label: label.value,
      longitude: longitude.value, latitude: latitude.value }, '正在应用位置…');
  });
  useAutomatic.addEventListener('click', () => void save({ mode: 'automatic' }, '正在获取 Windows 位置…'));
  if (current?.mode === 'automatic') automaticMode.checked = true;
  showMode();
  select(current);
  if (!current) open();
  if (current?.mode === 'automatic' && !sessionStorage.getItem(autoChecked)) {
    sessionStorage.setItem(autoChecked, 'yes');
    updateLocation({ mode: 'automatic', refresh: true }).then(place => {
      if (place?.mode === 'automatic' && ['id', 'longitude', 'latitude'].some(key => place[key] !== current[key])) {
        window.location.reload();
      }
    }).catch(() => {});
  }
}
