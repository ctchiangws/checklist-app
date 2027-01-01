// Live backend: Supabase (Google login, database, photo storage, live updates).
// Access rules are enforced by supabase/schema.sql, not by this file.
window.SupabaseStore = (cfg) => {
  const { DAY, addDays, todayIn } = Util;
  const BUCKET = 'photos';
  const HISTORY_DAYS = 30;
  const urls = new Map();
  let sb, uid = null, notify = () => {}, channel = null, timer = null, hiddenAt = 0;
  const empty = () => ({ users: [], groups: [], members: [], templates: [], checklists: [], entries: [], photos: [] });

  const must = ({ data, error }) => { if (error) throw error; return data; };

  // The API returns at most 1000 rows per request, so page through.
  async function all(make) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const rows = must(await make().range(i, i + 999));
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  }

  function loadScript(src) {
    return new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = () => no(new Error('Cannot load ' + src));
      document.head.append(s);
    });
  }

  async function load() {
    if (!uid) { api.state = empty(); return; }
    must(await sb.rpc('generate_checklists'));
    const since = addDays(new Date().toISOString().slice(0, 10), -HISTORY_DAYS);
    const [users, groups, members, templates, checklists, entries, photos] = await Promise.all([
      all(() => sb.from('profiles').select('*').order('name').order('id')),
      all(() => sb.from('groups').select('*').order('name').order('id')),
      all(() => sb.from('group_members').select('*').order('group_id').order('user_id')),
      all(() => sb.from('templates').select('*').order('title').order('id')),
      all(() => sb.from('checklists').select('*').gte('due_date', since).order('due_date').order('id')),
      all(() => sb.from('entries').select('*, checklists!inner(due_date)').gte('checklists.due_date', since)
        .order('checklist_id').order('item_id')),
      all(() => sb.from('photos').select('*, checklists!inner(due_date)').gte('checklists.due_date', since)
        .order('created_at').order('id')),
    ]);
    api.state = { users, groups, members, templates, checklists, entries, photos };
  }

  // Remove files whose keep time is over. Any member's visit triggers it;
  // the database only allows this for photos that have really expired.
  async function purge() {
    const rows = must(await sb.from('photos').select('id, path').eq('purged', false)
      .lte('expires_at', new Date().toISOString()).limit(100));
    if (!rows.length) return;
    must(await sb.storage.from(BUCKET).remove(rows.map((r) => r.path)));
    must(await sb.rpc('mark_purged', { ids: rows.map((r) => r.id) }));
  }

  const same = { entries: (a, b) => a.checklist_id === b.checklist_id && a.item_id === b.item_id, photos: (a, b) => a.id === b.id };
  function put(table, row) {
    const list = api.state[table];
    const i = list.findIndex((x) => same[table](x, row));
    if (i >= 0) list[i] = { ...list[i], ...row }; else list.push(row);
  }

  const reloadSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => load().then(notify).catch(console.error), 500);
  };

  function subscribe() {
    channel = sb.channel('app');
    // Answers and photos arrive row by row; only structure changes reload everything.
    for (const table of ['entries', 'photos']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, (p) => {
        if (p.eventType === 'DELETE') api.state[table] = api.state[table].filter((x) => !same[table](x, p.old));
        else put(table, p.new);
        notify();
      });
    }
    for (const table of ['profiles', 'groups', 'group_members', 'templates', 'checklists']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, reloadSoon);
    }
    channel.subscribe();
  }

  const api = {
    demo: false, state: empty(),
    now: () => Date.now(),
    user: () => api.state.users.find((u) => u.id === uid) || null,
    onChange(fn) { notify = fn; },

    async init() {
      await loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2');
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { flowType: 'pkce' } });
      const { session } = must(await sb.auth.getSession());
      uid = session?.user.id || null;
      if (!uid) return;
      await load();
      subscribe();
      purge().catch(console.error);
      // Phones drop the live connection in the background, so catch up on return.
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) hiddenAt = Date.now();
        else if (Date.now() - hiddenAt > 30000) reloadSoon();
      });
    },

    async signIn() {
      must(await sb.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } },
      }));
    },
    async signOut() { await sb.auth.signOut({ scope: 'local' }); location.reload(); },

    async setAdmin(id, on) {
      must(await sb.from('profiles').update({ is_admin: on }).eq('id', id));
      await load(); notify();
    },

    async saveGroup(g, memberIds) {
      const row = { name: g.name, tz: g.tz };
      const id = g.id
        ? (must(await sb.from('groups').update(row).eq('id', g.id)), g.id)
        : must(await sb.from('groups').insert(row).select('id').single()).id;
      const old = api.state.members.filter((m) => m.group_id === id).map((m) => m.user_id);
      const add = memberIds.filter((u) => !old.includes(u));
      const del = old.filter((u) => !memberIds.includes(u));
      if (add.length) must(await sb.from('group_members').insert(add.map((user_id) => ({ group_id: id, user_id }))));
      if (del.length) must(await sb.from('group_members').delete().eq('group_id', id).in('user_id', del));
      await load(); notify();
    },

    async saveTemplate(t, applyNow) {
      const { id, created_at, ...row } = t;
      const saved = id
        ? must(await sb.from('templates').update(row).eq('id', id).select().single())
        : must(await sb.from('templates').insert(row).select().single());
      if (applyNow && id) {
        let q = sb.from('checklists')
          .update({ title: saved.title, items: saved.items, photo_days: saved.photo_days }).eq('template_id', id);
        if (saved.freq !== 'once') {
          q = q.eq('due_date', todayIn(api.state.groups.find((g) => g.id === saved.group_id).tz));
        }
        must(await q);
      }
      await load(); notify();
    },

    async saveEntry(checklist_id, item_id, patch) {
      // Only the changed column is sent, so one person's note never overwrites another's tick.
      put('entries', must(await sb.from('entries')
        .upsert({ checklist_id, item_id, ...patch }, { onConflict: 'checklist_id,item_id' }).select().single()));
      notify();
    },

    async addPhoto(checklist_id, item_id, blob) {
      const path = `${checklist_id}/${crypto.randomUUID()}.jpg`;
      must(await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '86400' }));
      const res = await sb.from('photos').insert({ checklist_id, item_id, path }).select().single();
      if (res.error) { await sb.storage.from(BUCKET).remove([path]); throw res.error; }
      put('photos', res.data);
      notify();
    },
    async deletePhoto(p) {
      must(await sb.storage.from(BUCKET).remove([p.path]));
      must(await sb.from('photos').delete().eq('id', p.id));
      api.state.photos = api.state.photos.filter((x) => x.id !== p.id);
      notify();
    },
    async photoUrl(p) {
      const hit = urls.get(p.id);
      if (hit && hit.until > Date.now()) return hit.url;
      const { signedUrl } = must(await sb.storage.from(BUCKET).createSignedUrl(p.path, 86400));
      urls.set(p.id, { url: signedUrl, until: Date.now() + DAY / 2 });
      return signedUrl;
    },
  };
  return api;
};
