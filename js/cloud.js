/* HorizonCut: talks to the accounts service (see cloud/setup.sql). Nothing here runs unless js/config.js is filled in,
 * and nothing is sent about what you edit: only what you choose to post. */
(function (HC) {
  'use strict';
  const { url, key, clips, projects } = HC.config;
  const STORE = 'horizoncut-session';
  let session = null;
  try { session = JSON.parse(localStorage.getItem(STORE)); } catch (_) { /* signed out */ }

  function keep(s) {
    session = s && { access: s.access_token, refresh: s.refresh_token, until: Date.now() + s.expires_in * 1000, id: s.user.id };
    try {
      if (session) localStorage.setItem(STORE, JSON.stringify(session));
      else localStorage.removeItem(STORE);
    } catch (_) { /* lasts until the page closes */ }
  }

  const PLAIN = {
    invalid_credentials: 'That username and password don\'t match.',
    user_already_exists: 'That username is taken.',
    weak_password: 'Choose a longer password.',
    over_request_rate_limit: 'Too many tries. Wait a few minutes and try again.',
    signup_disabled: 'New accounts are switched off at the moment.',
  };
  async function send(path, { body, token, type, method = 'POST', headers } = {}) {
    let r;
    try {
      r = await fetch(url + path, {
        method, body: body === undefined ? undefined : type ? body : JSON.stringify(body),
        headers: { apikey: key, 'Content-Type': type || 'application/json', ...(token && { Authorization: 'Bearer ' + token }), ...headers },
      });
    } catch (_) { throw new Error('Can\'t reach HorizonCut online. Check your internet and try again.'); }
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { /* not JSON */ }
    if (r.ok) return data;
    const d = data || {};
    const e = new Error(PLAIN[d.error_code] || (r.status === 429 ? PLAIN.over_request_rate_limit : d.message || d.msg || 'Something went wrong. Try again.'));
    e.status = r.status;
    e.code = d.code;
    throw e;
  }

  let renewing = null;
  async function token() {
    if (!session) return null;
    if (Date.now() < session.until - 60000) return session.access;
    renewing = renewing || send('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: session.refresh } })
      .then(keep, (e) => { if (e.status >= 400 && e.status < 500 && e.status !== 429) keep(null); throw e; })
      .finally(() => { renewing = null; });
    try { await renewing; } catch (e) { if (session) throw e; }
    return session && session.access;
  }
  const call = async (fn, args = {}) => send('/rest/v1/rpc/' + fn, { body: args, token: await token() });

  // Accounts have no email. The service wants something email-shaped, so it gets one on its own address, where no mail exists.
  const handle = (username) => `${username.toLowerCase()}@${/^(localhost|127\.)/.test(new URL(url).hostname) ? 'local.supabase.co' : new URL(url).hostname}`;
  const tidy = (code) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  function newCode() {
    const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', out = [];
    while (out.length < 24) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && out.length < 24) out.push(letters[b % 31]);
    return out.join('').match(/.{4}/g).join('-');
  }

  HC.cloud = {
    on: !!(url && key),
    clips: !!(url && key && clips),
    projects: !!(url && key && projects),
    get signedIn() { return !!session; },
    get userId() { return session && session.id; },
    call,
    /** Resolves to the recovery code, which is shown once and stored only in scrambled form. */
    async join(username, password) {
      if (!(await call('name_free', { p_username: username }))) throw new Error('That username is taken.');
      // With "Confirm email" on, an account would be made that nobody could open, and its username lost.
      const set = await send('/auth/v1/settings', { method: 'GET' });
      if (!set.mailer_autoconfirm || set.disable_signup) throw new Error('Joining isn\'t open yet. Please try again soon.');
      const s = await send('/auth/v1/signup', { body: { email: handle(username), password } });
      keep(s);
      return this.begin();
    },
    async begin() {
      const code = newCode();
      await call('start_profile', { p_recovery: tidy(code) });
      return code;
    },
    async login(username, password) {
      keep(await send('/auth/v1/token?grant_type=password', { body: { email: handle(username), password } }));
    },
    recover: (username, code, password) => call('recover', { p_username: username, p_recovery: tidy(code), p_password: password }),
    async logout() {
      const t = session && session.access;
      keep(null);
      if (t) send('/auth/v1/logout', { token: t }).catch(() => {});
    },
    me: () => (session ? call('me') : Promise.resolve(null)),
    fileUrl: (path) => `${url}/storage/v1/object/public/clips/${path}`,
    /** Uploads one file into this person's own folder, reporting progress from 0 to 1. */
    async upload(blob, ext, onProgress) {
      const t = await token();
      if (!t) throw new Error('Please log in first.');
      const path = `${session.id}/${[...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('')}.${ext}`;
      await new Promise((ok, no) => {
        const x = new XMLHttpRequest();
        x.open('POST', `${url}/storage/v1/object/clips/${path}`);
        x.setRequestHeader('apikey', key);
        x.setRequestHeader('Authorization', 'Bearer ' + t);
        x.setRequestHeader('Content-Type', ext === 'mp4' ? 'video/mp4' : 'image/jpeg');
        x.setRequestHeader('Cache-Control', 'max-age=31536000');
        if (onProgress) x.upload.onprogress = (e) => onProgress(e.loaded / e.total);
        x.onload = () => (x.status < 300 ? ok() : no(new Error(x.status === 413 ? 'That video is too big to post.' : 'The upload didn\'t work. Try again.')));
        x.onerror = () => no(new Error('The upload was cut off. Check your internet and try again.'));
        x.send(blob);
      });
      return path;
    },
    /* Files of projects kept in the cloud. Only their owner can reach these. */
    async put(path, blob, onProgress) {
      const t = await token();
      if (!t) throw new Error('Please log in first.');
      await new Promise((ok, no) => {
        const x = new XMLHttpRequest();
        x.open('POST', `${url}/storage/v1/object/projects/${path}`);
        x.setRequestHeader('apikey', key);
        x.setRequestHeader('Authorization', 'Bearer ' + t);
        x.setRequestHeader('Content-Type', 'application/octet-stream');
        if (onProgress) x.upload.onprogress = (e) => onProgress(e.loaded / e.total);
        x.onload = () => {
          if (x.status < 300 || /Duplicate|already exists/.test(x.responseText)) ok();
          else no(new Error(/row-level security/.test(x.responseText) ? 'Your cloud space is full. This project is still safe on this device.' : 'The upload didn\'t work. Try again.'));
        };
        x.onerror = () => no(new Error('The upload was cut off. Check your internet and try again.'));
        x.send(blob.slice(0, blob.size, 'application/octet-stream'));
      });
    },
    async get(path) {
      let r;
      try { r = await fetch(`${url}/storage/v1/object/authenticated/projects/${path}`, { headers: { apikey: key, Authorization: 'Bearer ' + (await token()) } }); } catch (_) { r = null; }
      if (!r || !r.ok) throw new Error('The download was cut off. Check your internet and try again.');
      return r.blob();
    },
    drop: async (path) => send('/storage/v1/object/projects/' + path, { method: 'DELETE', token: await token() }).catch(() => {}),
    removeFile: async (path) => send('/storage/v1/object/clips/' + path, { method: 'DELETE', token: await token() }).catch(() => {}),
  };
})(globalThis.HC);
