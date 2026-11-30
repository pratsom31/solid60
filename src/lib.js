// Solid 60 — storage, date and data logic. Pure functions that take a
// Storage-like object so they can be unit-tested without a browser.

export const STORAGE_KEY = "solid60_data";
export const STORAGE_START = "solid60_start";
export const STORAGE_USER = "solid60_user";
export const STORAGE_WARNED = "solid60_warned";
export const STORAGE_CYCLES = "solid60_cycles";
const PHOTO_PREFIX = "solid60_photo_";
const OWNED_PREFIX = "solid60_";

export const photoKey = (dayKey) => PHOTO_PREFIX + dayKey;

// Every key this app owns, including per-day photo keys.
export function ownedKeys(storage) {
  const keys = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(OWNED_PREFIX)) keys.push(k);
  }
  return keys;
}

export function load(storage, key, fallback) {
  try {
    const v = storage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

// Returns true on success, false on quota/other failure — callers must
// surface the failure instead of pretending the save happened.
export function save(storage, key, val) {
  try {
    storage.setItem(key, JSON.stringify(val));
    return true;
  } catch {
    return false;
  }
}

// Local calendar date as YYYY-MM-DD (not UTC: a check-in after midnight must
// land on the day the user is actually living in).
export function localDateKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Unclamped: can exceed 60 (completion) and is at least 1.
export function dayNumber(start, now = Date.now()) {
  const diff = Math.floor((now - new Date(start)) / 86400000);
  return Math.max(diff + 1, 1);
}

// Merge a patch into one day's entry without mutating the input. Used so
// multi-field writes (photo + blur flag) land in a single save instead of
// two writes that both spread the same stale state.
export function applyDayPatch(data, dayK, patch) {
  return { ...data, [dayK]: { ...(data[dayK] || {}), ...patch } };
}

// Day number of a YYYY-MM-DD key relative to the challenge's start date,
// counted on local calendar dates (so times of day can't shift it by one).
export function dayIndexFromStart(start, dayKey) {
  if (!start || !dayKey) return null;
  const s = start instanceof Date ? start : new Date(start);
  if (isNaN(s)) return null;
  const [y, m, d] = dayKey.split("-").map(Number);
  if (!y || !m || !d) return null;
  const startDay = new Date(s.getFullYear(), s.getMonth(), s.getDate());
  const target = new Date(y, m - 1, d);
  return Math.round((target - startDay) / 86400000) + 1;
}

// A stable message-of-the-day: same reframe all day, changes tomorrow.
export function mindsetIndexFor(date, count) {
  const day = Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  return ((day % count) + count) % count;
}

// Move photos embedded in the main data blob (old format) into their own
// per-day keys. Removes them from the blob. Never deletes check-ins/notes.
// Returns { data, migrated, failed } — failed>0 means some photos could not
// be written (quota); those stay embedded so nothing is lost.
export function migratePhotos(storage, data) {
  const next = {};
  let migrated = 0;
  let failed = 0;
  for (const [day, entry] of Object.entries(data || {})) {
    if (entry && typeof entry.photo === "string" && entry.photo.startsWith("data:")) {
      if (save(storage, photoKey(day), entry.photo)) {
        const { photo, ...rest } = entry;
        next[day] = { ...rest, photo: true };
        migrated++;
      } else {
        next[day] = entry;
        failed++;
      }
    } else {
      next[day] = entry;
    }
  }
  return { data: next, migrated, failed };
}

// Resolve the photo for one day: new per-day key, or legacy embedded value.
export function resolvePhoto(storage, day, entry) {
  if (!entry || !entry.photo) return null;
  if (typeof entry.photo === "string" && entry.photo.startsWith("data:")) return entry.photo;
  return load(storage, photoKey(day), null);
}

// All photos as [[dayKey, dataUrl], ...] sorted by day.
export function allPhotos(storage, data) {
  return Object.entries(data || {})
    .filter(([, d]) => d && d.photo)
    .map(([day]) => [day, resolvePhoto(storage, day, data[day])])
    .filter(([, url]) => !!url)
    .sort(([a], [b]) => a.localeCompare(b));
}

// Full backup: every owned key, photos included, plus a format marker.
export function exportBundle(storage) {
  const keys = ownedKeys(storage);
  const values = {};
  for (const k of keys) values[k] = storage.getItem(k);
  return { app: "solid60", version: 2, exportedAt: new Date().toISOString(), values };
}

// Validate a parsed backup file. Returns { ok, error?, values? }.
export function validateBundle(obj) {
  if (!obj || typeof obj !== "object") return { ok: false, error: "Not a JSON object." };
  if (obj.app !== "solid60") return { ok: false, error: "Not a Solid 60 backup file." };
  const values = obj.values;
  if (!values || typeof values !== "object") return { ok: false, error: "Backup has no data section." };
  const user = values[STORAGE_USER] ? load({ getItem: (k) => values[k] }, STORAGE_USER, null) : null;
  const start = values[STORAGE_START] ? load({ getItem: (k) => values[k] }, STORAGE_START, null) : null;
  if (!user || typeof user.name !== "string" || !user.name) {
    return { ok: false, error: "Backup is missing a valid user." };
  }
  if (!start || isNaN(new Date(start))) {
    return { ok: false, error: "Backup is missing a valid start date." };
  }
  for (const [k, v] of Object.entries(values)) {
    if (!k.startsWith(OWNED_PREFIX)) return { ok: false, error: `Backup contains a foreign key: ${k}` };
    if (typeof v !== "string") return { ok: false, error: `Corrupt value for ${k}.` };
    try { JSON.parse(v); } catch { return { ok: false, error: `Corrupt JSON in ${k}.` }; }
  }
  return { ok: true, values };
}

// Write a validated backup over current storage. Only touches owned keys;
// current owned keys that are absent from the backup are removed first.
// Returns { ok, error?, failed? } — failed lists keys that would not save.
export function importBundle(storage, values) {
  for (const k of ownedKeys(storage)) storage.removeItem(k);
  const failed = [];
  for (const [k, v] of Object.entries(values)) {
    try {
      storage.setItem(k, v);
    } catch {
      failed.push(k);
    }
  }
  return failed.length ? { ok: false, error: `Storage full — ${failed.length} item(s) could not be written.`, failed } : { ok: true };
}

// Clamp numeric log fields to sensible ranges; empty stays empty.
const FIELD_RANGES = {
  steps: [0, 200000],
  energy: [1, 5],
  sleep: [0, 100],
  rhr: [20, 220],
};
export function clampField(field, value) {
  if (!(field in FIELD_RANGES)) return value;
  if (value === "" || value === null || value === undefined) return "";
  const n = Number(value);
  if (!isFinite(n)) return "";
  const [min, max] = FIELD_RANGES[field];
  return Math.min(Math.max(Math.round(n * 10) / 10, min), max);
}

// Archive summary for a finished cycle, kept across "start new cycle".
export function cycleSummary(user, start, data, photoCount) {
  const values = Object.values(data || {});
  const days = values.filter((d) => d.checkedIn).length;
  return {
    name: user?.name || null,
    started: start,
    finished: new Date().toISOString(),
    checkedIn: days,
    ran: values.filter((d) => d.ran).length,
    circuits: values.filter((d) => d.circuit).length,
    photos: photoCount,
  };
}

// Remove only Solid 60-owned keys (never a blanket clear()).
export function resetOwned(storage) {
  for (const k of ownedKeys(storage)) storage.removeItem(k);
}
