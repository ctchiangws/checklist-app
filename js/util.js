// Shared helpers used by both stores and the UI.
window.Util = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const DAY = 86400000;
  const toMs = (d) => Date.parse(d + 'T00:00:00Z');
  const addDays = (d, n) => new Date(toMs(d) + n * DAY).toISOString().slice(0, 10);

  // Calendar date (YYYY-MM-DD) in a time zone.
  const todayIn = (tz, now = Date.now()) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(now));

  // Keep in step with public.is_due() in supabase/schema.sql.
  function isDue(t, day) {
    if (!t.active || day < t.start_date || (t.end_date && day > t.end_date)) return false;
    const d = new Date(toMs(day));
    switch (t.freq) {
      case 'daily': return true;
      case 'weekly': return (t.weekdays || []).includes(d.getUTCDay());
      case 'interval': return Math.round((toMs(day) - toMs(t.start_date)) / DAY) % Math.max(t.every_n || 1, 1) === 0;
      case 'monthly': {
        const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
        return d.getUTCDate() === Math.min(t.month_day || 1, last);
      }
      default: return false;
    }
  }

  // An abnormal item only counts as finished once it has a note or a photo.
  function itemDone(item, entry, photoCount) {
    const v = entry?.value;
    if (v == null || v === '') return false;
    if (item.type === 'status' && v === 'ng') return !!(entry.note && entry.note.trim()) || photoCount > 0;
    return true;
  }

  // Shrink a photo in the browser before upload, to save storage and traffic.
  async function compress(file, max = 1280, quality = 0.7) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('image'))), 'image/jpeg', quality));
  }

  return { esc, DAY, addDays, todayIn, isDue, itemDone, compress };
})();
