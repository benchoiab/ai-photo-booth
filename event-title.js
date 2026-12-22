// Shared by the phone, iPad and print desk. Older deployments use this browser's title.
function setupEventTitle(onChange) {
  const cfg = window.APP_CONFIG || {};
  const defaultTitle = (cfg.EVENT_TITLE || '').trim() || 'AI PHOTO BOOTH';
  const heading = document.getElementById('eventTitle');
  const pageName = document.title.split(' | ')[0];
  const storageKey = 'photoBooth.eventTitle:' + new URL('.', location.href).pathname;
  let localTitle = '';
  let sharedTitle = null; // null = local mode, empty string = shared default
  let value;
  let synced = false;

  function render() {
    const nextTitle = (sharedTitle ?? localTitle) || defaultTitle;
    if (value === nextTitle) return;
    value = nextTitle;
    heading.textContent = value;
    document.title = pageName + ' | ' + value;
    if (onChange) onChange(value);
  }

  try {
    localTitle = localStorage.getItem(storageKey) || '';
  } catch {
    // A browser with storage disabled can still use a title for this session.
  }
  render();

  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey && event.key !== null) return;
    localTitle = event.newValue || '';
    render();
  });

  function sync(data) {
    if (data.eventTitle === null || typeof data.eventTitle === 'string') {
      synced = true;
      sharedTitle = data.eventTitle;
      render();
    }
  }

  async function load() {
    const url = cfg.GAS_WEB_APP_URL;
    if (!url || url.includes('YOUR_DEPLOYMENT_ID')) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
      const data = await response.json();
      // A lookup or upload may already have supplied a more recent title.
      if (data.success && !synced) sync(data);
    } catch {
      // Keep the displayed title. The next successful lookup or upload also syncs it.
    } finally {
      clearTimeout(timeout);
    }
  }

  async function save(title, password) {
    const override = title === defaultTitle ? '' : title;
    if (sharedTitle !== null) {
      const response = await fetch(cfg.GAS_WEB_APP_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'set_event_title', title: override, password })
      });
      const data = await response.json();
      if (!data.success || typeof data.eventTitle !== 'string') {
        throw new Error(data.error || '無法儲存活動標題，請重試。');
      }
      sync(data);
      return;
    }

    localTitle = override;
    render();
    try {
      if (override) localStorage.setItem(storageKey, override);
      else localStorage.removeItem(storageKey);
    } catch {
      return '瀏覽器未能儲存設定，標題只適用於本次開啟的頁面。';
    }
  }

  return {
    defaultTitle,
    get value() { return value; },
    get sharedTitle() { return sharedTitle; },
    load,
    sync,
    save
  };
}
