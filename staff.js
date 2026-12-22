// The workspace is an inert <template> until the server accepts this tab's session.
function startStaffPage(workspaceName, start) {
  const storageKey = 'photoBooth.staff:' + new URL('.', location.href).pathname;
  const endpoint = window.APP_CONFIG?.GAS_WEB_APP_URL;
  let token = '';
  let expiresAt = 0;

  const login = document.createElement('main');
  login.className = 'min-h-screen flex items-center justify-center px-5 py-8';
  login.innerHTML = `
    <div class="w-full max-w-sm">
      <form id="staffLogin" class="bg-white rounded-2xl border border-[#E5E4DF] p-6 sm:p-8">
        <div class="flex items-center gap-3 mb-6">
          <span class="grid place-items-center w-10 h-10 bg-[#141413] text-white rounded-xl">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <rect x="5" y="10" width="14" height="11" rx="2.5" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" stroke-linecap="round" />
            </svg>
          </span>
          <div>
            <p class="text-[11px] font-semibold tracking-widest text-[#6B6A65]">AI PHOTO BOOTH</p>
            <h1 class="font-bold text-xl"></h1>
          </div>
        </div>
        <label class="block font-semibold text-sm mb-2" for="staffPassword">員工密碼</label>
        <div class="relative">
          <input id="staffPassword" type="password" required maxlength="256" autocomplete="current-password"
            autocapitalize="none" spellcheck="false" aria-describedby="loginError"
            class="w-full rounded-xl border border-[#D1D0C9] px-3.5 py-3 pr-16 text-base select-text focus:outline-[#D94826]" />
          <button id="showPassword" type="button" class="absolute inset-y-0 right-0 px-4 text-sm font-medium text-[#6B6A65]">顯示</button>
        </div>
        <p id="loginError" role="alert" hidden class="mt-3 text-sm text-rose-700"></p>
        <button type="submit" class="studio-btn w-full mt-5 py-3.5 rounded-xl font-semibold bg-[#D94826] hover:bg-[#BF3B1C] text-white disabled:opacity-60">登入</button>
      </form>
      <a href="./index.html" class="block mt-5 text-center text-sm font-medium text-[#6B6A65] hover:text-[#141413]">返回手機上傳頁</a>
    </div>`;
  login.querySelector('h1').textContent = workspaceName;
  document.body.prepend(login);
  const form = login.querySelector('form');
  const input = login.querySelector('input');
  const reveal = login.querySelector('#showPassword');
  const submit = login.querySelector('[type="submit"]');
  const error = login.querySelector('#loginError');

  function storeToken(value) {
    token = value;
    try {
      if (value) sessionStorage.setItem(storageKey, value);
      else sessionStorage.removeItem(storageKey);
    } catch {
      // With browser storage disabled, keep the session in memory until navigation.
    }
  }

  async function post(action, fields) {
    if (!endpoint || endpoint.includes('YOUR_DEPLOYMENT_ID')) throw new Error('尚未設定後端網址。');
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...fields, action }),
      keepalive: action === 'staff_logout'
    });
    if (!response.ok) throw new Error('未能連接工作台，請稍後再試。');
    return response.json();
  }

  function lock() {
    storeToken('');
    document.body.replaceChildren();
    location.reload();
  }

  async function request(action, fields) {
    if (!token || Date.now() >= expiresAt) {
      lock();
      throw new Error('請重新登入。');
    }
    const data = await post(action, { ...fields, token });
    if (data.errorCode === 'AUTH_REQUIRED') {
      lock();
      throw new Error(data.error);
    }
    return data;
  }

  function openWorkspace(session) {
    storeToken(session.token || token);
    expiresAt = session.expiresAt;
    input.value = '';
    login.remove();
    const workspace = document.getElementById('staffWorkspace');
    workspace.replaceWith(workspace.content);
    document.getElementById('btnLogout').addEventListener('click', () => {
      post('staff_logout', { token }).catch(() => {});
      lock();
    });
    setTimeout(lock, expiresAt - Date.now());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() >= expiresAt) lock();
    });
    // A restored page must recheck the session before displaying cached photos.
    window.addEventListener('pagehide', () => { document.body.hidden = true; });
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) location.reload();
    });
    start(request);
  }

  async function authenticate() {
    const restoring = Boolean(token);
    input.disabled = reveal.disabled = submit.disabled = true;
    submit.textContent = restoring ? '驗證登入中…' : '登入中…';
    error.hidden = true;
    let session;
    try {
      session = restoring
        ? await post('staff_session', { token })
        : await post('staff_login', { password: input.value.trim() });
      if (!session.success || !(session.token || token) || !(session.expiresAt > Date.now())) {
        throw new Error(session.error || '登入已過期，請重新登入。');
      }
    } catch (err) {
      storeToken('');
      input.disabled = reveal.disabled = submit.disabled = false;
      submit.textContent = '登入';
      error.textContent = err.message || '無法登入，請重試。';
      error.hidden = false;
      input.value = '';
      if (!restoring) input.focus();
      return;
    }
    openWorkspace(session);
  }

  reveal.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    reveal.textContent = show ? '隱藏' : '顯示';
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!submit.disabled) authenticate();
  });
  try {
    token = sessionStorage.getItem(storageKey) || '';
  } catch {
    // This tab will ask for the password each time it opens.
  }
  if (token) authenticate();
}
