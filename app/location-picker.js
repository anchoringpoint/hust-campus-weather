const byId = id => document.getElementById(id);

async function readResponse(response) {
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || '位置服务暂不可用');
  return value;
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
  let selected = current;
  let searchCounter = 0;
  let saving = false;

  function select(place) {
    selected = place;
    longitude.value = place?.id === current?.id ? (current?.longitude ?? '') : '';
    latitude.value = place?.id === current?.id ? (current?.latitude ?? '') : '';
    summary.textContent = place ? [place.name, place.region].filter(Boolean).join(' · ') : '请选择搜索结果';
    apply.disabled = !place;
    for (const button of results.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.city === place?.id));
    }
  }
  const open = () => {
    dialog.showModal();
    searchInput.focus();
  };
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
  byId('location-choice').addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !selected) return;
    saving = true;
    apply.disabled = true;
    status.textContent = '正在应用位置…';
    try {
      await readResponse(await fetch('/location', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: selected.id, longitude: longitude.value, latitude: latitude.value }),
      }));
      window.location.reload();
    } catch (error) {
      status.textContent = error.message;
      saving = false;
      apply.disabled = false;
    }
  });
  select(current);
  if (!current) open();
}
