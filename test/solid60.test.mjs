// Tests for the storage/date/export logic. Run: npm test (node --test).
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import {
  STORAGE_KEY, STORAGE_START, STORAGE_USER, STORAGE_CYCLES, photoKey,
  load, save, localDateKey, dayNumber, mindsetIndexFor,
  applyDayPatch, dayIndexFromStart,
  migratePhotos, resolvePhoto, allPhotos, exportBundle, validateBundle,
  importBundle, clampField, cycleSummary, resetOwned, ownedKeys,
} from "../src/lib.js";

// In-memory Storage stand-in with an optional failure switch.
function memStorage(failKeys = new Set()) {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i],
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (failKeys.has(k)) throw new Error("QuotaExceededError");
      map.set(k, String(v));
    },
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

const PHOTO = "data:image/jpeg;base64,AAAA";

// ── save() honesty ───────────────────────────────────────────
test("save returns false on quota failure instead of pretending", () => {
  const s = memStorage(new Set(["x"]));
  assert.equal(save(s, "x", { a: 1 }), false);
  assert.equal(save(s, "y", { a: 1 }), true);
});

// ── photo migration ──────────────────────────────────────────
test("migratePhotos moves embedded photos to per-day keys, keeps logs", () => {
  const s = memStorage();
  const data = {
    "2026-09-20": { checkedIn: true, ran: true, notes: "first", photo: PHOTO, photoBlur: true },
    "2026-09-21": { checkedIn: true },
  };
  const m = migratePhotos(s, data);
  assert.equal(m.migrated, 1);
  assert.equal(m.failed, 0);
  // photo left the blob, replaced by a marker; check-ins/notes untouched
  assert.equal(m.data["2026-09-20"].photo, true);
  assert.equal(m.data["2026-09-20"].checkedIn, true);
  assert.equal(m.data["2026-09-20"].notes, "first");
  assert.equal(m.data["2026-09-20"].photoBlur, true);
  // landed in its own key, resolvable
  assert.equal(load(s, photoKey("2026-09-20"), null), PHOTO);
  assert.equal(resolvePhoto(s, "2026-09-20", m.data["2026-09-20"]), PHOTO);
});

test("migratePhotos keeps photos embedded when the write fails (no loss)", () => {
  const s = memStorage(new Set([photoKey("2026-09-20")]));
  const data = { "2026-09-20": { checkedIn: true, photo: PHOTO } };
  const m = migratePhotos(s, data);
  assert.equal(m.migrated, 0);
  assert.equal(m.failed, 1);
  assert.equal(m.data["2026-09-20"].photo, PHOTO); // still there, not lost
  assert.equal(resolvePhoto(s, "2026-09-20", m.data["2026-09-20"]), PHOTO);
});

test("allPhotos mixes migrated and legacy photos, sorted", () => {
  const s = memStorage();
  save(s, photoKey("2026-09-21"), PHOTO);
  const data = {
    "2026-09-21": { photo: true },
    "2026-09-20": { photo: PHOTO }, // legacy embedded
    "2026-09-22": { checkedIn: true },
  };
  const photos = allPhotos(s, data);
  assert.deepEqual(photos.map(([d]) => d), ["2026-09-20", "2026-09-21"]);
});

// ── multi-field day writes (photo + blur) ────────────────────
test("applyDayPatch sets photo and photoBlur in one write", () => {
  const data = { "2026-09-20": { checkedIn: true, notes: "hi" } };
  const next = applyDayPatch(data, "2026-09-20", { photo: true, photoBlur: true });
  assert.equal(next["2026-09-20"].photo, true);
  assert.equal(next["2026-09-20"].photoBlur, true);
  assert.equal(next["2026-09-20"].checkedIn, true, "other fields survive");
  assert.equal(next["2026-09-20"].notes, "hi");
  assert.equal(data["2026-09-20"].photo, undefined, "input not mutated");
  // A second patch keeps the first field instead of spreading stale state.
  const next2 = applyDayPatch(next, "2026-09-20", { notes: "edited" });
  assert.equal(next2["2026-09-20"].photo, true);
  assert.equal(next2["2026-09-20"].notes, "edited");
});

test("App saves the photo marker and blur flag in a single update", () => {
  const src = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  // Regression guard: these must not be two chained calls (stale-state bug).
  assert.doesNotMatch(src, /updateData\([^)]*"photo"[^)]*\)\s*&&/);
  assert.match(src, /updateDay\(dk,\s*\{\s*photo:\s*true,\s*photoBlur:\s*blurFace\s*\}\)/);
});

// ── local dates ──────────────────────────────────────────────
test("localDateKey uses the local calendar, not UTC", () => {
  // 2026-01-05 00:30 local in a UTC+2 zone would be 2026-01-04 in UTC;
  // construct explicitly so the test is timezone-independent.
  const d = new Date(2026, 0, 5, 0, 30);
  assert.equal(localDateKey(d), "2026-01-05");
});

test("dayNumber is unclamped past 60 and at least 1", () => {
  const start = "2026-09-20T08:00:00Z";
  const now = new Date("2026-11-29T08:00:00Z").getTime(); // 70 days later
  assert.equal(dayNumber(start, now), 71);
  assert.equal(dayNumber(start, new Date("2026-09-20T09:00:00Z").getTime()), 1);
});

test("photo day labels count local calendar days, so first day is Day 1", () => {
  // Start late in the day; a timestamp-based diff would show Day 0.
  const start = "2026-11-26T22:30:00";
  assert.equal(dayIndexFromStart(start, "2026-11-26"), 1);
  assert.equal(dayIndexFromStart(start, "2026-11-27"), 2);
  assert.equal(dayIndexFromStart(start, "2026-12-25"), 30);
  assert.equal(dayIndexFromStart(null, "2026-11-26"), null);
});

test("mindset message is stable within a day and changes next day", () => {
  const morning = new Date(2026, 10, 29, 8);
  const evening = new Date(2026, 10, 29, 23);
  const nextDay = new Date(2026, 10, 30, 1);
  assert.equal(mindsetIndexFor(morning, 12), mindsetIndexFor(evening, 12));
  assert.equal((mindsetIndexFor(morning, 12) + 1) % 12, mindsetIndexFor(nextDay, 12));
});

// ── export / import ──────────────────────────────────────────
function seededStorage() {
  const s = memStorage();
  save(s, STORAGE_USER, { name: "Pat", goal: "comeback", joined: "2026-09-20T08:00:00Z" });
  save(s, STORAGE_START, "2026-09-20T08:00:00Z");
  save(s, STORAGE_KEY, { "2026-09-20": { checkedIn: true, photo: true } });
  save(s, photoKey("2026-09-20"), PHOTO);
  return s;
}

test("export bundle round-trips through validate + import on a fresh device", () => {
  const src = seededStorage();
  const bundle = exportBundle(src);
  // serializable as a file
  const file = JSON.parse(JSON.stringify(bundle));
  const v = validateBundle(file);
  assert.equal(v.ok, true);
  const dst = memStorage();
  const r = importBundle(dst, v.values);
  assert.equal(r.ok, true);
  assert.deepEqual(load(dst, STORAGE_USER, null), load(src, STORAGE_USER, null));
  assert.deepEqual(load(dst, STORAGE_KEY, null), load(src, STORAGE_KEY, null));
  assert.equal(load(dst, photoKey("2026-09-20"), null), PHOTO);
});

test("validateBundle rejects junk, foreign apps and foreign keys", () => {
  assert.equal(validateBundle(null).ok, false);
  assert.equal(validateBundle({ app: "other", values: {} }).ok, false);
  assert.equal(validateBundle({ app: "solid60", values: {} }).ok, false); // no user/start
  const bad = exportBundle(seededStorage());
  bad.values["evil_key"] = "{}";
  assert.equal(validateBundle(bad).ok, false);
  const corrupt = exportBundle(seededStorage());
  corrupt.values[STORAGE_KEY] = "{not json";
  assert.equal(validateBundle(corrupt).ok, false);
});

test("import clears previous owned keys but nothing foreign", () => {
  const dst = memStorage();
  save(dst, STORAGE_KEY, { "2020-01-01": { checkedIn: true } });
  dst.setItem("other_app_key", '"keep me"');
  const bundle = exportBundle(seededStorage());
  importBundle(dst, bundle.values);
  const imported = load(dst, STORAGE_KEY, {});
  assert.deepEqual(imported, load(seededStorage(), STORAGE_KEY, {}));
  assert.equal(imported["2020-01-01"], undefined); // previous device's data gone
  assert.equal(dst.getItem("other_app_key"), '"keep me"');
});

test("importBundle reports write failures honestly", () => {
  const values = exportBundle(seededStorage()).values;
  const dst = memStorage(new Set([photoKey("2026-09-20")]));
  const r = importBundle(dst, values);
  assert.equal(r.ok, false);
  assert.match(r.error, /storage full/i);
});

// ── clamping ─────────────────────────────────────────────────
test("clampField enforces sensible ranges and keeps empty empty", () => {
  assert.equal(clampField("steps", -50), 0);
  assert.equal(clampField("steps", 999999), 200000);
  assert.equal(clampField("energy", 999), 5);
  assert.equal(clampField("energy", 0), 1);
  assert.equal(clampField("sleep", 3.700000047683716), 3.7);
  assert.equal(clampField("rhr", 300), 220);
  assert.equal(clampField("steps", ""), "");
  assert.equal(clampField("notes", "free text"), "free text");
});

// ── cycles / reset ───────────────────────────────────────────
test("cycleSummary totals the finished challenge", () => {
  const data = {
    a: { checkedIn: true, ran: true },
    b: { checkedIn: true, circuit: true },
    c: { checkedIn: false },
  };
  const sum = cycleSummary({ name: "Pat" }, "2026-09-20T08:00:00Z", data, 3);
  assert.equal(sum.checkedIn, 2);
  assert.equal(sum.ran, 1);
  assert.equal(sum.circuits, 1);
  assert.equal(sum.photos, 3);
});

test("resetOwned removes only solid60 keys, including photo keys", () => {
  const s = seededStorage();
  save(s, STORAGE_CYCLES, []);
  s.setItem("other_app_key", '"keep me"');
  resetOwned(s);
  assert.equal(ownedKeys(s).length, 0);
  assert.equal(s.getItem("other_app_key"), '"keep me"');
});
