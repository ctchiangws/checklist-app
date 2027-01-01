// Demo backend: everything lives in this browser's IndexedDB.
// Same interface as store-supabase.js. Open two tabs to act as two people.
window.DemoStore = () => {
  const { DAY, addDays, todayIn, isDue } = Util;
  const ACCOUNTS = [
    { id: 'u-admin', name: 'Admin', email: 'admin@example.com', is_admin: true },
    { id: 'u-budi', name: 'Budi', email: 'budi@example.com', is_admin: false },
    { id: 'u-siti', name: 'Siti', email: 'siti@example.com', is_admin: false },
    { id: 'u-new', name: '新同事 / New user', email: 'new@example.com', is_admin: false },
  ];
  const chan = new BroadcastChannel('checklist-demo');
  const urls = new Map();
  let db, me = null, notify = () => {};
  const empty = () => ({ users: [], groups: [], members: [], templates: [], checklists: [], entries: [], photos: [] });

  function seed() {
    const now = Date.now();
    const items = [
      { id: 'i1', type: 'status', label: { zh: '滅火器外觀', id: 'Kondisi alat pemadam api', en: 'Fire extinguisher condition' } },
      { id: 'i2', type: 'number', label: { zh: '室內溫度 (°C)', id: 'Suhu ruangan (°C)', en: 'Room temperature (°C)' } },
      { id: 'i3', type: 'check', label: { zh: '地面已清潔', id: 'Lantai sudah bersih', en: 'Floor cleaned' } },
    ];
    return {
      ...empty(), offset: 0,
      users: ACCOUNTS.slice(0, 3).map((u) => ({ ...u })),
      groups: [{ id: 'g1', name: 'Demo A', tz: 'Asia/Jakarta' }],
      members: [{ group_id: 'g1', user_id: 'u-budi' }, { group_id: 'g1', user_id: 'u-siti' }],
      templates: [{
        id: 't1', group_id: 'g1', title: '每日巡檢 / Daily check', items, freq: 'daily', weekdays: [], every_n: 1,
        month_day: 1, start_date: todayIn('Asia/Jakarta', now), end_date: null, photo_days: 7, active: true,
      }],
    };
  }

  // Each change reads and writes inside one transaction, so tabs cannot overwrite each other.
  function tx(mode, fn) {
    return new Promise((ok, no) => {
      const t = db.transaction('kv', mode);
      const st = t.objectStore('kv');
      const r = st.get('state');
      let out;
      r.onsuccess = () => {
        try {
          const s = r.result || seed();
          out = fn(s);
          if (mode === 'readwrite') st.put(s, 'state');
        } catch (e) { no(e); t.abort(); }
      };
      t.oncomplete = () => ok(out);
      t.onerror = () => no(t.error);
    });
  }

  const now = (s) => Date.now() + (s.offset || 0) * DAY;

  function housekeeping(s) {
    for (const t of s.templates) {
      const g = s.groups.find((x) => x.id === t.group_id);
      const today = todayIn(g.tz, now(s));
      const due = t.freq === 'once' ? (t.active && t.start_date <= today ? t.start_date : null)
        : (isDue(t, today) ? today : null);
      if (due && !s.checklists.some((c) => c.template_id === t.id && c.due_date === due)) {
        s.checklists.push({
          id: crypto.randomUUID(), template_id: t.id, group_id: t.group_id, title: t.title,
          due_date: due, items: structuredClone(t.items), photo_days: t.photo_days,
        });
      }
    }
    for (const p of s.photos) {
      if (!p.purged && Date.parse(p.expires_at) <= now(s)) { p.purged = true; delete p.blob; }
    }
  }

  // Mimic the database rules: members only see their own groups.
  function visible(s) {
    const u = s.users.find((x) => x.id === me);
    if (!u) return empty();
    const mine = new Set(s.members.filter((m) => m.user_id === me).map((m) => m.group_id));
    const see = (gid) => u.is_admin || mine.has(gid);
    const lists = s.checklists.filter((c) => see(c.group_id));
    const ids = new Set(lists.map((c) => c.id));
    const members = s.members.filter((m) => see(m.group_id));
    const known = new Set([me, ...members.map((m) => m.user_id), ...s.entries.filter((e) => ids.has(e.checklist_id)).map((e) => e.updated_by)]);
    return {
      users: s.users.filter((x) => u.is_admin || known.has(x.id)),
      groups: s.groups.filter((g) => see(g.id)),
      members,
      templates: s.templates.filter((t) => see(t.group_id)),
      checklists: lists,
      entries: s.entries.filter((e) => ids.has(e.checklist_id)),
      photos: s.photos.filter((p) => ids.has(p.checklist_id)),
    };
  }

  const api = {
    demo: true, accounts: ACCOUNTS, state: empty(), offset: 0,
    now: () => Date.now() + api.offset * DAY,
    user: () => api.state.users.find((u) => u.id === me) || null,
    onChange(fn) { notify = fn; },

    async init() {
      db = await new Promise((ok, no) => {
        const r = indexedDB.open('checklist-demo', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      });
      me = sessionStorage.getItem('demo-user');
      chan.onmessage = () => refresh();
      await change(() => {});
    },

    async signIn(id) {
      me = id;
      sessionStorage.setItem('demo-user', id);
      // A person joins the signed-in list on first login.
      await change((s) => {
        if (!s.users.some((u) => u.id === id)) s.users.push({ ...ACCOUNTS.find((a) => a.id === id) });
      });
    },
    async signOut() { me = null; sessionStorage.removeItem('demo-user'); await refresh(); },
    nextDay: () => change((s) => { s.offset = (s.offset || 0) + 1; }),
    async reset() {
      urls.clear();
      await change((s) => { for (const k of Object.keys(s)) delete s[k]; Object.assign(s, seed()); });
    },

    setAdmin: (id, on) => change((s) => { s.users.find((u) => u.id === id).is_admin = on; }),

    saveGroup: (g, memberIds) => change((s) => {
      const row = { id: g.id || crypto.randomUUID(), name: g.name, tz: g.tz };
      const old = s.groups.find((x) => x.id === row.id);
      if (old) Object.assign(old, row); else s.groups.push(row);
      s.members = s.members.filter((m) => m.group_id !== row.id)
        .concat(memberIds.map((user_id) => ({ group_id: row.id, user_id })));
    }),

    saveTemplate: (t, applyNow) => change((s) => {
      const row = structuredClone({ ...t, id: t.id || crypto.randomUUID() });
      const i = s.templates.findIndex((x) => x.id === row.id);
      if (i >= 0) s.templates[i] = row; else s.templates.push(row);
      if (applyNow) {
        const today = todayIn(s.groups.find((g) => g.id === row.group_id).tz, now(s));
        for (const c of s.checklists) {
          if (c.template_id === row.id && (row.freq === 'once' || c.due_date === today)) {
            Object.assign(c, { title: row.title, items: structuredClone(row.items), photo_days: row.photo_days });
          }
        }
      }
    }),

    saveEntry: (checklist_id, item_id, patch) => change((s) => {
      let e = s.entries.find((x) => x.checklist_id === checklist_id && x.item_id === item_id);
      if (!e) { e = { checklist_id, item_id, value: null, note: null }; s.entries.push(e); }
      Object.assign(e, patch, { updated_by: me, updated_at: new Date(now(s)).toISOString() });
    }),

    addPhoto: (checklist_id, item_id, blob) => change((s) => {
      const c = s.checklists.find((x) => x.id === checklist_id);
      s.photos.push({
        id: crypto.randomUUID(), checklist_id, item_id, blob, created_by: me, purged: false,
        created_at: new Date(now(s)).toISOString(),
        expires_at: new Date(now(s) + c.photo_days * DAY).toISOString(),
      });
    }),
    deletePhoto: (p) => change((s) => { s.photos = s.photos.filter((x) => x.id !== p.id); }),
    async photoUrl(p) {
      if (!urls.has(p.id)) urls.set(p.id, URL.createObjectURL(p.blob));
      return urls.get(p.id);
    },
  };

  async function refresh() {
    await tx('readonly', (s) => { api.offset = s.offset || 0; api.state = visible(s); });
    notify();
  }
  async function change(fn) {
    await tx('readwrite', (s) => { fn(s); housekeeping(s); });
    chan.postMessage(1);
    await refresh();
  }
  return api;
};
