(() => {
  const { esc, todayIn, itemDone, compress } = Util;
  const { t, label } = I18N;
  const cfg = window.APP_CONFIG || {};
  // Add ?demo to the address to try the demo even when Supabase is set up.
  const demo = new URLSearchParams(location.search).has('demo');
  const S = cfg.supabaseUrl && cfg.supabaseKey && !demo ? SupabaseStore(cfg) : DemoStore();
  const $ = (id) => document.getElementById(id);
  const MAX_PHOTOS = 3;
  const ZONES = ['Asia/Taipei', 'Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'];
  const FREQS = ['once', 'daily', 'weekly', 'interval', 'monthly'];
  const TYPES = ['check', 'status', 'number', 'text'];
  let draft = null;        // unsaved group or form being edited
  let groupFilter = '';
  let ready = false;

  const route = () => location.hash.replace(/^#\/?/, '').split('/');
  const go = (h) => { if (location.hash === h) render(); else location.hash = h; };
  const byId = (list, id) => list.find((x) => x.id === id);
  const userName = (id) => { const u = byId(S.state.users, id); return u ? u.name || u.email : '—'; };
  const option = (v, text, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(text)}</option>`;

  function toast(msg) {
    $('toast').textContent = msg;
    $('toast').classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => $('toast').classList.remove('show'), 2600);
  }
  async function attempt(fn) {
    try { return await fn(); } catch (e) { console.error(e); toast(`${t('error')}: ${e.message || e}`); return undefined; }
  }

  /* ---------- progress ---------- */
  const photosOf = (cid, iid) => S.state.photos.filter((p) => p.checklist_id === cid && p.item_id === iid);
  const entryOf = (cid, iid) => S.state.entries.find((e) => e.checklist_id === cid && e.item_id === iid);
  function progress(c) {
    const done = c.items.filter((i) => itemDone(i, entryOf(c.id, i.id), photosOf(c.id, i.id).length)).length;
    const g = byId(S.state.groups, c.group_id);
    const complete = done === c.items.length;
    return { done, total: c.items.length, complete, late: !complete && c.due_date < todayIn(g?.tz || ZONES[0], S.now()) };
  }

  /* ---------- pages ---------- */
  function topBar(user, page) {
    const langs = `<select data-chg="lang" aria-label="Language">${I18N.LANGS.map((l) => option(l, I18N.NAMES[l], I18N.lang)).join('')}</select>`;
    const nav = user ? `<a href="#/" class="${page !== 'admin' ? 'on' : ''}">${t('home')}</a>${user.is_admin
      ? `<a href="#/admin/templates" class="${page === 'admin' ? 'on' : ''}">${t('admin')}</a>` : ''}` : '';
    const demo = S.demo ? `<div class="demo"><div class="bar"><span>${t('demo_mode')}</span>${user
      ? `<button data-act="next-day">${t('demo_next')}</button>` : ''}<button data-act="reset">${t('demo_reset')}</button></div></div>` : '';
    return `<div class="bar"><strong>${t('app')}</strong>${nav}${langs}${user
      ? `<button data-act="signout">${t('signout')} (${esc(user.name || user.email)})</button>` : ''}</div>${demo}`;
  }

  function loginPage() {
    const body = S.demo
      ? `<p class="muted">${t('demo_pick')}</p>${S.accounts.map((a) =>
        `<button class="btn alt" data-act="signin" data-id="${a.id}">${esc(a.name)}<br><span class="muted">${esc(a.email)}</span></button>`).join('')}`
      : `<button class="btn google" data-act="signin">${t('signin')}</button>`;
    return `<div class="login"><h1>${t('app')}</h1>${body}</div>`;
  }

  function homePage(user) {
    const { groups, members } = S.state;
    if (!user.is_admin && !members.some((m) => m.user_id === user.id)) return `<div class="card">${t('no_group')}</div>`;
    if (groupFilter && !byId(groups, groupFilter)) groupFilter = '';
    const sec = { open: [], overdue: [], done: [] };
    for (const c of S.state.checklists) {
      if (groupFilter && c.group_id !== groupFilter) continue;
      const p = progress(c);
      sec[p.complete ? 'done' : p.late ? 'overdue' : 'open'].push([c, p]);
    }
    const filter = groups.length > 1 ? `<div><select data-chg="filter" aria-label="${t('group')}">${option('', t('all_groups'), groupFilter)}${
      groups.map((g) => option(g.id, g.name, groupFilter)).join('')}</select></div>` : '';
    const html = Object.entries(sec).filter(([, l]) => l.length).map(([k, l]) =>
      `<h2 class="${k === 'overdue' ? 'late' : ''}">${t('sec_' + k)} (${l.length})</h2>${
        l.sort((a, b) => b[0].due_date.localeCompare(a[0].due_date)).map(([c, p]) => `
        <a class="card" href="#/c/${esc(c.id)}">
          <div class="row"><strong>${esc(c.title)}</strong><span class="count">${p.done}/${p.total}</span></div>
          <div class="muted">${esc(byId(groups, c.group_id)?.name)} · ${I18N.date(c.due_date)}</div>
          <progress max="${p.total}" value="${p.done}" aria-label="${p.done}/${p.total}"></progress>
        </a>`).join('')}`).join('');
    return `<div class="head"><h1>${t('home')}</h1>${filter}</div>${html || `<div class="card">${t('empty')}</div>`}
      <p class="muted">${t('last30')}</p>`;
  }

  function control(item, v) {
    const box = (val) => `<label class="opt ${val}"><input type="checkbox" data-chg="tick" data-v="${val}"${v === val ? ' checked' : ''}>${t(val)}</label>`;
    const boxes = { check: ['done'], status: ['ok', 'ng', 'na'] }[item.type];
    if (boxes) return `<div class="seg" role="group" aria-label="${esc(label(item.label))}">${boxes.map(box).join('')}</div>`;
    return `<input type="${item.type}" ${item.type === 'number' ? 'step="any" inputmode="decimal"' : ''} data-chg="value" value="${esc(v)}" aria-label="${esc(label(item.label))}">`;
  }

  function checklistPage(user, id) {
    const c = byId(S.state.checklists, id);
    if (!c) return `<p>${t('not_found')}</p><a href="#/">${t('back')}</a>`;
    const p = progress(c);
    const items = c.items.map((item, n) => {
      const e = entryOf(c.id, item.id);
      const photos = photosOf(c.id, item.id);
      const done = itemDone(item, e, photos.length);
      const ng = item.type === 'status' && e?.value === 'ng';
      return `<section class="card item ${ng ? 'issue' : done ? 'finished' : ''}" data-item="${esc(item.id)}">
        <p>${n + 1}. ${esc(label(item.label))}</p>
        ${control(item, e?.value ?? '')}
        ${ng && !done ? `<div class="hint">${t('ng_hint')}</div>` : ''}
        <textarea rows="1" data-chg="note" maxlength="2000" placeholder="${t('note')}" aria-label="${t('note')}">${esc(e?.note)}</textarea>
        <div class="photos">${photos.map((ph) => ph.purged ? `<div class="gone">${t('photo_expired')}</div>`
          : `<button class="ph" data-act="view" data-id="${esc(ph.id)}" aria-label="${t('photo')}"><img data-photo="${esc(ph.id)}" alt=""></button>`).join('')}
          ${photos.length < MAX_PHOTOS ? `<span class="btn alt file">＋ ${t('add_photo')}<input type="file" accept="image/*" multiple data-chg="photo" aria-label="${t('add_photo')}"></span>` : ''}
        </div>
        ${e?.updated_by ? `<div class="muted">${esc(userName(e.updated_by))} · ${I18N.time(e.updated_at)}</div>` : ''}
      </section>`;
    }).join('');
    return `<a href="#/">← ${t('back')}</a>
      <div class="head"><h1>${esc(c.title)}</h1><span class="count">${p.done}/${p.total}</span></div>
      <div class="muted ${p.late ? 'late' : ''}">${esc(byId(S.state.groups, c.group_id)?.name)} · ${I18N.date(c.due_date)}${p.late ? ' · ' + t('sec_overdue') : ''} · ${t('keep')} ${c.photo_days} ${t('days')}</div>
      <progress max="${p.total}" value="${p.done}" aria-label="${p.done}/${p.total}"></progress><br>${items}`;
  }

  function repeatText(f) {
    if (f.freq === 'weekly') return `${t('f_weekly')} ${f.weekdays.map(I18N.weekday).join(' ')}`;
    if (f.freq === 'interval') return `${t('f_interval')} (${f.every_n})`;
    if (f.freq === 'monthly') return `${t('f_monthly')} (${f.month_day})`;
    if (f.freq === 'once') return `${t('f_once')} ${I18N.date(f.start_date)}`;
    return t('f_daily');
  }

  function adminPage(user, tab) {
    const tabs = `<nav class="tabs">${['templates', 'groups', 'users'].map((k) =>
      `<a href="#/admin/${k}" class="${k === tab ? 'on' : ''}">${t(k)}</a>`).join('')}</nav>`;
    const { users, groups, members, templates } = S.state;
    if (tab === 'users') {
      return `${tabs}<p class="muted">${t('users_hint')}</p><div class="card">${users.map((u) => `
        <div class="row person"><div>${esc(u.name || u.email)}${u.id === user.id ? ` (${t('you')})` : ''}<br><span class="muted">${esc(u.email)}</span></div>
        <label class="tick"><input type="checkbox" data-chg="admin" data-id="${esc(u.id)}"${u.is_admin ? ' checked' : ''}${u.id === user.id ? ' disabled' : ''}>${t('is_admin')}</label></div>`).join('')}</div>`;
    }
    if (tab === 'groups') {
      return `${tabs}<p><a class="btn" href="#/admin/group/new">＋ ${t('new_group')}</a></p>${groups.map((g) => `
        <a class="card" href="#/admin/group/${esc(g.id)}"><div class="row"><strong>${esc(g.name)}</strong><span class="count">${
          members.filter((m) => m.group_id === g.id).length} ${t('people')}</span></div><div class="muted">${esc(g.tz)}</div></a>`).join('')}`;
    }
    return `${tabs}<p>${groups.length ? `<a class="btn" href="#/admin/template/new">＋ ${t('new_template')}</a>` : t('need_group')}</p>${templates.map((f) => `
      <a class="card" href="#/admin/template/${esc(f.id)}"><div class="row"><strong>${esc(f.title)}</strong>
      <span class="tag ${f.active ? '' : 'off'}">${t(f.active ? 'active' : 'paused')}</span></div>
      <div class="muted">${esc(byId(groups, f.group_id)?.name)} · ${esc(repeatText(f))} · ${f.items.length} ${t('items')}</div></a>`).join('')}`;
  }

  function groupEditor(id) {
    if (!draft) {
      const g = byId(S.state.groups, id);
      if (!g && id !== 'new') return `<p>${t('not_found')}</p>`;
      draft = { id: g?.id, name: g?.name || '', tz: g?.tz || ZONES[0], members: S.state.members.filter((m) => m.group_id === g?.id).map((m) => m.user_id) };
    }
    return `<a href="#/admin/groups">← ${t('back')}</a><div class="head"><h1>${t(draft.id ? 'edit' : 'new_group')}</h1></div>
      <label class="field"><span>${t('group_name')}</span><input type="text" id="g-name" maxlength="80" value="${esc(draft.name)}"></label>
      <label class="field"><span>${t('tz')}</span><select id="g-tz">${ZONES.map((z) => option(z, z, draft.tz)).join('')}</select></label>
      <h2>${t('members')}</h2><p class="muted">${t('users_hint')}</p>
      <div class="card">${S.state.users.map((u) => `<label class="tick person"><input type="checkbox" name="member" value="${esc(u.id)}"${
        draft.members.includes(u.id) ? ' checked' : ''}><span>${esc(u.name || u.email)}<br><span class="muted">${esc(u.email)}</span></span></label>`).join('')}</div>
      <button class="btn" data-act="save-group">${t('save')}</button>`;
  }

  const newItem = () => ({ id: Math.random().toString(36).slice(2, 10), type: 'status', label: {} });

  function templateEditor(id) {
    const { groups, templates } = S.state;
    if (!draft) {
      const f = byId(templates, id);
      if (!f && (id !== 'new' || !groups.length)) return `<p>${t('not_found')}</p>`;
      draft = f ? structuredClone(f) : {
        group_id: groups[0].id, title: '', items: [newItem()], freq: 'daily', weekdays: [1, 2, 3, 4, 5], every_n: 2, month_day: 1,
        start_date: todayIn(groups[0].tz, S.now()), end_date: null, photo_days: 7, active: true,
      };
    }
    const d = draft;
    const others = I18N.LANGS.filter((l) => l !== I18N.lang);
    const extra = {
      weekly: `<div class="checks">${[1, 2, 3, 4, 5, 6, 0].map((w) => `<label><input type="checkbox" name="wd" value="${w}"${d.weekdays.includes(w) ? ' checked' : ''}>${I18N.weekday(w)}</label>`).join('')}</div>`,
      interval: `<label class="field"><span>${t('every_n')}</span><input type="number" id="f-n" min="1" max="365" value="${d.every_n}"></label>`,
      monthly: `<label class="field"><span>${t('month_day')}</span><input type="number" id="f-md" min="1" max="31" value="${d.month_day}"></label>`,
    }[d.freq] || '';
    return `<a href="#/admin/templates">← ${t('back')}</a><div class="head"><h1>${t(d.id ? 'edit' : 'new_template')}</h1></div>
      <label class="field"><span>${t('title')}</span><input type="text" id="f-title" maxlength="120" value="${esc(d.title)}"></label>
      <div class="grid">
        <label class="field"><span>${t('group')}</span><select id="f-group"${d.id ? ' disabled' : ''}>${groups.map((g) => option(g.id, g.name, d.group_id)).join('')}</select></label>
        <label class="field"><span>${t('repeat')}</span><select id="f-freq" data-chg="redraw">${FREQS.map((f) => option(f, t('f_' + f), d.freq)).join('')}</select></label>
        <label class="field"><span>${t('keep')}</span><select id="f-keep">${[3, 7, 14, 30].map((n) => `<option value="${n}"${n === d.photo_days ? ' selected' : ''}>${n} ${t('days')}</option>`).join('')}</select></label>
      </div>${extra}
      <div class="grid">
        <label class="field"><span>${t('start')}</span><input type="date" id="f-start" value="${esc(d.start_date)}"></label>
        ${d.freq === 'once' ? '' : `<label class="field"><span>${t('end')}</span><input type="date" id="f-end" value="${esc(d.end_date)}"></label>`}
      </div>
      <h2>${t('items')}</h2>
      ${d.items.map((it, i) => `<div class="card edit-item" data-i="${i}">
        <input type="text" data-l="${I18N.lang}" maxlength="300" placeholder="${t('item_text')}" aria-label="${t('item_text')} ${i + 1}" value="${esc(it.label[I18N.lang])}">
        <select data-type aria-label="${t('items')} ${i + 1}">${TYPES.map((y) => option(y, t('ty_' + y), it.type)).join('')}</select>
        <details${!it.label[I18N.lang] && others.some((l) => it.label[l]) ? ' open' : ''}><summary class="muted">${t('translate')}</summary>${others.map((l) => `<input type="text" data-l="${l}" maxlength="300" placeholder="${I18N.NAMES[l]}" aria-label="${I18N.NAMES[l]}" value="${esc(it.label[l])}">`).join('')}</details>
        <div class="tools"><button class="icon" data-act="move" data-by="-1" aria-label="${t('up')}"${i ? '' : ' disabled'}>↑</button>
          <button class="icon" data-act="move" data-by="1" aria-label="${t('down')}"${i < d.items.length - 1 ? '' : ' disabled'}>↓</button>
          <button class="icon" data-act="del-item" aria-label="${t('delete')}">✕</button></div></div>`).join('')}
      <p><button class="btn alt" data-act="add-item">＋ ${t('add_item')}</button></p>
      <div class="card"><label class="tick"><input type="checkbox" id="f-active"${d.active ? ' checked' : ''}>${t('active')}</label>
      ${d.id ? `<br><label class="tick"><input type="checkbox" id="f-apply" checked><span>${t('apply_now')}<br><span class="muted">${t('apply_hint')}</span></span></label>` : ''}</div>
      <button class="btn" data-act="save-template">${t('save')}</button>`;
  }

  // Copy what is typed on screen into the draft before redrawing or saving.
  function readDraft() {
    const val = (id) => $(id)?.value;
    if ($('g-name')) {
      draft.name = val('g-name').trim();
      draft.tz = val('g-tz');
      draft.members = [...document.querySelectorAll('[name=member]:checked')].map((x) => x.value);
    }
    if ($('f-title')) {
      const d = draft;
      d.title = val('f-title').trim();
      d.group_id = val('f-group');
      d.photo_days = +val('f-keep');
      d.start_date = val('f-start');
      if ($('f-end')) d.end_date = val('f-end') || null;
      if (document.querySelector('[name=wd]')) d.weekdays = [...document.querySelectorAll('[name=wd]:checked')].map((x) => +x.value);
      if ($('f-n')) d.every_n = Math.min(365, Math.max(1, Math.round(+val('f-n')) || 1));
      if ($('f-md')) d.month_day = Math.min(31, Math.max(1, Math.round(+val('f-md')) || 1));
      d.active = $('f-active').checked;
      d.freq = val('f-freq');
      document.querySelectorAll('.edit-item').forEach((el) => {
        const it = d.items[+el.dataset.i];
        it.type = el.querySelector('[data-type]').value;
        el.querySelectorAll('[data-l]').forEach((x) => { it.label[x.dataset.l] = x.value.trim(); });
      });
    }
  }

  /* ---------- rendering ---------- */
  function render() {
    if (!ready) return;
    const user = S.user();
    const [page, a, b] = route();
    document.title = t('app');
    $('top').innerHTML = topBar(user, page);
    let html;
    if (!user) html = loginPage();
    else if (page === 'c') html = checklistPage(user, a);
    else if (page === 'admin' && user.is_admin) {
      html = a === 'group' ? groupEditor(b) : a === 'template' ? templateEditor(b) : adminPage(user, a);
    } else html = homePage(user);
    $('main').innerHTML = html;
    document.querySelectorAll('img[data-photo]').forEach(async (img) => {
      const p = byId(S.state.photos, img.dataset.photo);
      try { img.src = await S.photoUrl(p); } catch (e) { console.error(e); }
    });
  }

  // Someone else's change must not wipe what this person is typing or eat a click
  // in progress, so wait until the pointer is up and no text box has focus.
  let pending = false, pointer = false;
  const typing = () => document.activeElement?.matches?.('main input[type=text], main input[type=number], main textarea');
  const flush = () => { if (pending && !pointer && !typing()) { pending = false; render(); } };
  const settle = () => setTimeout(flush, 60);
  S.onChange(() => {
    if (['group', 'template'].includes(route()[1]) && S.user()) return; // keep the editor as typed
    pending = true;
    flush();
  });
  addEventListener('pointerdown', () => { pointer = true; }, true);
  for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { setTimeout(() => { pointer = false; flush(); }, 30); }, true);
  addEventListener('focusout', settle);
  addEventListener('hashchange', () => { draft = null; pending = false; render(); scrollTo(0, 0); });

  /* ---------- actions ---------- */
  const itemId = (el) => el.closest('[data-item]').dataset.item;
  const actions = {
    signin: (el) => S.signIn(el.dataset.id),
    signout: async () => { await S.signOut(); go('#/'); },
    'next-day': () => S.nextDay(),
    reset: async () => { if (confirm(t('demo_reset_q'))) { await S.reset(); go('#/'); } },
    async view(el) {
      const p = byId(S.state.photos, el.dataset.id);
      const u = S.user();
      const dlg = $('viewer');
      dlg.innerHTML = `<img src="${esc(await S.photoUrl(p))}" alt="${t('photo')}"><div class="row">
        <span class="muted">${esc(userName(p.created_by))} · ${I18N.time(p.created_at)}</span><span>
        ${p.created_by === u.id || u.is_admin ? `<button class="btn alt" data-act="del-photo" data-id="${esc(p.id)}">${t('delete')}</button>` : ''}
        <button class="btn" data-act="close">${t('close')}</button></span></div>`;
      dlg.showModal();
    },
    close: () => $('viewer').close(),
    async 'del-photo'(el) {
      if (!confirm(t('del_photo_q'))) return;
      await S.deletePhoto(byId(S.state.photos, el.dataset.id));
      $('viewer').close();
    },
    'add-item'() { readDraft(); draft.items.push(newItem()); render(); [...document.querySelectorAll('.edit-item')].pop().querySelector('input').focus(); },
    'del-item'(el) { readDraft(); draft.items.splice(+el.closest('[data-i]').dataset.i, 1); render(); },
    move(el) {
      readDraft();
      const i = +el.closest('[data-i]').dataset.i, j = i + +el.dataset.by;
      [draft.items[i], draft.items[j]] = [draft.items[j], draft.items[i]];
      render();
    },
    async 'save-group'() {
      readDraft();
      if (!draft.name) return toast(t('need_name'));
      const { members, ...g } = draft;
      await S.saveGroup(g, members);
      toast(t('saved'));
      go('#/admin/groups');
    },
    async 'save-template'() {
      readDraft();
      const d = structuredClone(draft);
      d.items = d.items.filter((i) => label(i.label));
      if (d.freq === 'once') d.end_date = null;
      if (!d.title) return toast(t('need_name'));
      if (!d.items.length) return toast(t('need_items'));
      if (d.freq === 'weekly' && !d.weekdays.length) return toast(t('need_weekday'));
      if (!d.start_date || (d.end_date && d.end_date < d.start_date)) return toast(t('bad_dates'));
      await S.saveTemplate(d, !!$('f-apply')?.checked);
      toast(t('saved'));
      go('#/admin/templates');
    },
  };
  const changes = {
    lang(el) { if (draft) readDraft(); I18N.set(el.value); render(); },
    filter(el) { groupFilter = el.value; render(); },
    redraw() { readDraft(); render(); },
    admin: (el) => S.setAdmin(el.dataset.id, el.checked),
    value: (el) => S.saveEntry(route()[1], itemId(el), { value: el.value.trim() || null }),
    // An item holds one answer, so ticking a box clears the others; unticking clears the answer.
    async tick(el) {
      const boxes = [...el.closest('.seg').querySelectorAll('input')];
      boxes.forEach((b) => { b.checked = b === el && el.checked; b.disabled = true; });
      try { await S.saveEntry(route()[1], itemId(el), { value: el.checked ? el.dataset.v : null }); }
      finally { boxes.forEach((b) => { b.disabled = false; }); pending = true; flush(); } // show what was really saved
    },
    note: (el) => S.saveEntry(route()[1], itemId(el), { note: el.value.trim() || null }),
    async photo(el) {
      const cid = route()[1], iid = itemId(el);
      const files = [...el.files];
      const room = MAX_PHOTOS - photosOf(cid, iid).length;
      if (files.length > room) toast(t('photo_limit'));
      toast(t('loading'));
      for (const f of files.slice(0, room)) {
        let blob;
        try { blob = await compress(f); } catch { toast(t('photo_bad')); continue; }
        await S.addPhoto(cid, iid, blob);
      }
      if (files.length <= room) toast(t('saved'));
    },
  };
  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-act]');
    if (!el || el.disabled) return;
    el.disabled = true; // no double submit
    await attempt(() => actions[el.dataset.act](el));
    el.disabled = false;
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target.closest('[data-chg]');
    if (el) attempt(() => changes[el.dataset.chg](el));
  });

  $('main').innerHTML = `<p class="muted">${t('loading')}</p>`;
  attempt(async () => { await S.init(); ready = true; render(); });
})();
