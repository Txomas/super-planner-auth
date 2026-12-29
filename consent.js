// The consent screen of the Super Planner MCP server (docs/mcp.md): signs in with Google, shows who
// asks, approves or denies. No library: these four calls are all it needs, and a script from
// somebody else's server would run next to the web app's session. The session stays in memory.

const SUPABASE_URL = 'https://odirrcsfniuxbutaedjw.supabase.co'
const SUPABASE_KEY = 'sb_publishable_mTNLjP6pwAW9hMjC2j0rFg_Ea7O4qtJ'
const VERIFIER = 'sp.consent.verifier'

const app = document.getElementById('app')
const params = new URLSearchParams(location.search)
const authorizationId = params.get('authorization_id')

// ---------- the screen: texts go in as text, never as HTML ----------

const el = (tag, text, cls) => {
  const e = document.createElement(tag)
  if (text) e.textContent = text
  if (cls) e.className = cls
  return e
}
const show = (...parts) => app.replaceChildren(...parts)
const buttons = (...all) => {
  const row = el('div', '', 'row')
  row.append(...all)
  return row
}
const fail = (message) => show(
  el('h1', 'Не получилось'),
  el('p', message, 'error'),
  el('p', 'Попробуй подключить коннектор в claude.ai ещё раз.', 'muted'),
)

// ---------- Supabase Auth ----------

async function call(path, { token, body } = {}) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      apikey: SUPABASE_KEY,
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.msg || data.error_description || data.message || `Ошибка ${r.status}`)
  return data
}

const base64Url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

/** Off to Google; it comes back here with ?code=…, good only together with the verifier (PKCE). */
async function signIn() {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)))
  sessionStorage.setItem(VERIFIER, verifier)
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const back = `${location.origin}${location.pathname}?authorization_id=${encodeURIComponent(authorizationId)}`
  location.assign(`${SUPABASE_URL}/auth/v1/authorize?` + new URLSearchParams({
    provider: 'google',
    redirect_to: back,
    code_challenge: base64Url(new Uint8Array(hash)),
    code_challenge_method: 's256',
  }))
}

/** The access token after the way back from Google, null when there was none. */
async function signedIn() {
  const code = params.get('code')
  const verifier = sessionStorage.getItem(VERIFIER)
  sessionStorage.removeItem(VERIFIER)
  if (!code || !verifier) return null
  history.replaceState(null, '', `${location.pathname}?authorization_id=${encodeURIComponent(authorizationId)}`)
  const s = await call('token?grant_type=pkce', { body: { auth_code: code, code_verifier: verifier } })
  return s.access_token
}

function leaveTo(url) {
  // A registered client picks this address itself
  if (['javascript:', 'data:', 'blob:'].includes(new URL(url).protocol)) throw new Error('Неверный адрес возврата')
  location.replace(url)
}

// ---------- the steps ----------

async function run() {
  // The page before 2026-12-29 left its session here
  Object.keys(localStorage).filter((k) => k.startsWith('sb-odirrcsfniuxbutaedjw-auth-token'))
    .forEach((k) => localStorage.removeItem(k))

  if (window.top !== window.self) return show(el('p', 'Открой эту страницу в отдельной вкладке.'))
  if (!authorizationId) {
    return show(
      el('h1', 'Super Planner'),
      el('p', 'Эта страница открывается сама, когда коннектор Super Planner подключают в claude.ai.', 'muted'),
    )
  }
  const refused = params.get('error_description') || params.get('error')
  if (refused) return fail(refused)

  const token = await signedIn()
  if (!token) {
    const go = el('button', 'Войти через Google', 'primary')
    go.onclick = () => {
      go.disabled = true
      signIn().catch((e) => fail(e.message))
    }
    return show(
      el('h1', 'Super Planner'),
      el('p', 'Claude просит доступ к твоим данным в Super Planner. Сначала войди тем же аккаунтом, что и в приложении.'),
      buttons(go),
    )
  }

  const path = `oauth/authorizations/${encodeURIComponent(authorizationId)}`
  const asked = await call(path, { token })
  if (!asked.authorization_id) return leaveTo(asked.redirect_url) // already allowed earlier
  ask(asked, async (action) => leaveTo((await call(`${path}/consent`, { token, body: { action } })).redirect_url))
}

function ask(asked, decide) {
  const from = new URL(asked.redirect_uri)
  const host = from.host || asked.redirect_uri
  // Anyone can register a client (dynamic registration): only claude.ai is expected here
  const trusted = from.protocol === 'https:' && host === 'claude.ai'

  const who = el('p')
  who.append(
    el('b', asked.client?.name || 'Приложение'), ' ', el('span', `(${host})`, 'muted'), ' просит доступ к Super Planner.',
  )
  const deny = el('button', 'Отказать')
  const allow = el('button', 'Разрешить', 'primary')
  const send = (action) => {
    deny.disabled = allow.disabled = true
    decide(action).catch((e) => fail(e.message))
  }
  let armed = trusted
  allow.onclick = () => {
    if (armed) return send('approve')
    armed = true // a second tap, as for destructive actions in the app
    allow.textContent = 'Точно разрешить'
  }
  deny.onclick = () => send('deny')

  show(
    el('h1', 'Дать доступ?'),
    ...(trusted ? [] : [el('p', `Доступ просит не claude.ai, а ${host}. Если ты сейчас не подключал коннектор сам, ` +
      'нажми «Отказать».', 'warn')]),
    who,
    el('p', 'Сможет читать всё, что есть в планировщике.'),
    el('p', 'Сможет менять: задачи, ценности, план дня и «Главное», события, списки, блоки и шаблоны дня.'),
    el('p', `Аккаунт: ${asked.user?.email ?? ''}`, 'muted'),
    buttons(deny, allow),
  )
}

run().catch((e) => fail(e?.message || String(e)))
