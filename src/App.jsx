import { useState, useEffect, useRef } from "react";
import {
  STORAGE_KEY, STORAGE_START, STORAGE_USER, STORAGE_WARNED, STORAGE_CYCLES,
  photoKey, load, save, localDateKey, dayNumber, mindsetIndexFor,
  applyDayPatch, dayIndexFromStart,
  migratePhotos, resolvePhoto, allPhotos as collectPhotos,
  exportBundle, validateBundle, importBundle, clampField,
  cycleSummary, resetOwned,
} from "./lib.js";

const ORANGE = "#ff6b35";
const BG = "#0e0e0f";
const CARD = "#1a1a1c";
const BORDER = "#2a2a2c";
const MUTED = "#666";
const TEXT = "#f0ede8";
const GREEN = "#4caf50";
const SOFTGREEN = "#7ecf7e";
const RED = "#e05555";

const MINDSET = [
  { title: "You're not starting over.", body: "You're starting from experience. Every attempt taught you something. This one counts." },
  { title: "You have fat. You are not fat.", body: "Fat is something your body carries. It is not your identity. You have it. You can melt it. Those are very different things." },
  { title: "Two months. That's it.", body: "No lifetime commitments. No perfection required. Just 60 days of showing up — messy, tired, imperfect. That's the whole deal." },
  { title: "A bad day is not a broken streak.", body: "Miss a run? Rest. Feel flat? Walk. The only way to fail Solid 60 is to stop entirely. Everything else is just data." },
  { title: "Your body is already changing.", body: "Movement you did yesterday is already at work. Recovery is progress. Sleep is training. Trust the process you can't see yet." },
  { title: "Slow is not slow.", body: "Consistent beats spectacular every single time. The tortoise wasn't slow — it just didn't stop." },
  { title: "You left the house.", body: "That alone — getting dressed, walking out the door — is the hardest part on the hard days. You did it. That counts." },
  { title: "Consistency beats intensity.", body: "Four runs a week beats seven runs one week and zero the next. Boring consistency is the most powerful thing you can build." },
  { title: "Comparison is the thief.", body: "Your body, your baseline, your progress. Run your own race — literally." },
  { title: "All-or-nothing is a lie.", body: "You don't have to be perfect to make progress. Imperfect action taken consistently reshapes a life. Perfection just delays it." },
  { title: "This version of you chose this.", body: "Not because someone forced you. Not out of punishment. You decided. That agency is the foundation everything else is built on." },
  { title: "Rest is not failure.", body: "Recovery days are training days for your nervous system. Honouring rest is how you show up stronger next time." },
];

const WEEKLY = [
  { day: "Mon", location: "Santander café", activity: "Early run before 9am", type: "early" },
  { day: "Tue", location: "Santander café", activity: "Evening run", type: "evening" },
  { day: "Wed", location: "Library", activity: "Evening run", type: "evening" },
  { day: "Thu", location: "Santander café", activity: "Evening run", type: "evening" },
  { day: "Fri", location: "Home", activity: "Rest — home work day", type: "rest" },
  { day: "Sat", location: "Recovery", activity: "Walk + 20 min circuit", type: "recovery" },
  { day: "Sun", location: "Recovery", activity: "Walk + weekly check-in", type: "recovery" },
];

// Shrink a photo to at most maxDim on its long edge and re-encode as JPEG so
// 60 days of photos fit comfortably in local storage.
function downscalePhoto(dataUrl, maxDim = 1080, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => reject(new Error("Could not read that image"));
    img.src = dataUrl;
  });
}

export default function Solid60() {
  const [screen, setScreen] = useState("loading");
  const [user, setUser] = useState(null);
  const [data, setData] = useState({});
  const [photos, setPhotos] = useState([]); // [[dayKey, dataUrl], ...]
  const [startDate, setStartDate] = useState(null);
  const [cycles, setCycles] = useState([]);
  const [tab, setTab] = useState("today");
  const [photoModal, setPhotoModal] = useState(false);
  const [blurFace, setBlurFace] = useState(true);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [toast, setToast] = useState(null); // { msg, error }
  const [storageIssue, setStorageIssue] = useState(false);
  const [dataWarning, setDataWarning] = useState(false);
  const [onboardStep, setOnboardStep] = useState(0);
  const [nameInput, setNameInput] = useState("");
  const [goalInput, setGoalInput] = useState("");
  const [importMsg, setImportMsg] = useState(null); // { ok | err }
  const [newCycleModal, setNewCycleModal] = useState(false);
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const fileRef = useRef();
  const importRef = useRef();

  // One stable reframe per calendar day (was: random on every reload).
  const mindsetIdx = mindsetIndexFor(new Date(), MINDSET.length);

  useEffect(() => {
    const u = load(localStorage, STORAGE_USER, null);
    const raw = load(localStorage, STORAGE_KEY, {});
    // Old versions embedded photos in the main blob; move them out so every
    // keystroke no longer re-serializes megabytes and the blob can't blow the
    // storage quota. Unmovable photos stay embedded — nothing is lost.
    const m = migratePhotos(localStorage, raw);
    if (m.migrated > 0) save(localStorage, STORAGE_KEY, m.data);
    if (m.failed > 0) setStorageIssue(true);
    setData(m.data);
    setPhotos(collectPhotos(localStorage, m.data));
    setCycles(load(localStorage, STORAGE_CYCLES, []));
    const s = load(localStorage, STORAGE_START, null);
    if (u && s) {
      setUser(u);
      setStartDate(s);
      setScreen("app");
      const warned = load(localStorage, STORAGE_WARNED, false);
      if (!warned) { setDataWarning(true); save(localStorage, STORAGE_WARNED, true); }
    } else {
      setScreen("welcome");
    }
  }, []);

  // Write several fields in one save. Two back-to-back updateData calls would
  // both spread the same stale `data`, so the second silently drops the first.
  // Returns success; on failure the user hears about it — never a fake save.
  function updateDay(dayK, patch) {
    const next = applyDayPatch(data, dayK, patch);
    if (!save(localStorage, STORAGE_KEY, next)) {
      showToast("⚠ Couldn't save — device storage is full. Free space or export a backup.", true);
      return false;
    }
    setData(next);
    return true;
  }
  function updateData(dayK, field, value) {
    return updateDay(dayK, { [field]: value });
  }
  function toggleField(field) {
    const dk = localDateKey();
    const cur = (data[dk] || {})[field];
    if (updateData(dk, field, !cur) && !cur) showToast("✓ Logged");
  }
  function showToast(msg, error = false) {
    setToast({ msg, error });
    setTimeout(() => setToast(null), error ? 4000 : 2200);
  }

  function finishOnboard() {
    if (!nameInput.trim()) return;
    const u = { name: nameInput.trim(), goal: goalInput.trim(), joined: new Date().toISOString() };
    const s = new Date().toISOString();
    if (!save(localStorage, STORAGE_USER, u) || !save(localStorage, STORAGE_START, s)) {
      showToast("⚠ Couldn't save — device storage is full.", true);
      return;
    }
    setUser(u);
    setStartDate(s);
    setScreen("app");
    setDataWarning(true);
    save(localStorage, STORAGE_WARNED, true);
  }

  function handlePhoto(e) {
    const file = e.target.files[0];
    if (!file) return;
    setPhotoBusy(true);
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        setPhotoPreview(await downscalePhoto(ev.target.result));
      } catch {
        showToast("⚠ Couldn't read that image", true);
      } finally {
        setPhotoBusy(false);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = ""; // picking the same file twice still fires change
  }
  function savePhoto() {
    if (!photoPreview) return;
    const dk = localDateKey();
    // Photo goes to its own key first; only when that lands do we record it.
    if (!save(localStorage, photoKey(dk), photoPreview)) {
      showToast("⚠ Couldn't save photo — device storage is full.", true);
      return;
    }
    const ok = updateDay(dk, { photo: true, photoBlur: blurFace });
    if (!ok) return; // error already toasted; no fake success
    setPhotos(collectPhotos(localStorage, { ...data, [dk]: { ...(data[dk] || {}), photo: true, photoBlur: blurFace } }));
    setPhotoModal(false);
    setPhotoPreview(null);
    showToast("Photo saved");
  }

  function exportBackup() {
    const bundle = exportBundle(localStorage);
    const blob = new Blob([JSON.stringify(bundle)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `solid60-backup-${localDateKey()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setImportMsg({ ok: "Backup downloaded — keep it somewhere safe." });
  }
  function handleImport(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      let parsed;
      try {
        parsed = JSON.parse(ev.target.result);
      } catch {
        setImportMsg({ err: "That file isn't valid JSON." });
        return;
      }
      const v = validateBundle(parsed);
      if (!v.ok) { setImportMsg({ err: v.error }); return; }
      const r = importBundle(localStorage, v.values);
      if (!r.ok) { setImportMsg({ err: r.error }); return; }
      setImportMsg({ ok: "Backup restored — reloading…" });
      setTimeout(() => window.location.reload(), 900);
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  // Deliberate, safe: summary is archived to history first, then only Solid
  // 60-owned keys are removed. Requires an explicit checkbox confirmation.
  function startNewCycle() {
    const history = [...cycles, cycleSummary(user, startDate, data, photos.length)];
    resetOwned(localStorage);
    save(localStorage, STORAGE_CYCLES, history);
    window.location.reload();
  }

  const dk = localDateKey();
  const today = data[dk] || {};
  const currentDay = startDate ? dayNumber(startDate) : 1;
  const isComplete = currentDay > 60;
  const displayDay = Math.min(currentDay, 60);
  const allDays = startDate ? Array.from({ length: 60 }, (_, i) => {
    const d = new Date(new Date(startDate));
    d.setDate(d.getDate() + i);
    const k = localDateKey(d);
    return { num: i + 1, key: k, d: data[k] || {}, isToday: i + 1 === currentDay, isPast: i + 1 < currentDay };
  }) : [];

  const totalChecked = Object.values(data).filter(d => d.checkedIn).length;
  const totalRuns = Object.values(data).filter(d => d.ran).length;
  const totalCircuits = Object.values(data).filter(d => d.circuit).length;
  const pct = Math.min(100, Math.round((currentDay / 60) * 100));
  // Photo labels use local calendar dates, matching dayNumber/localDateKey.
  const photoDay = (k) => {
    const n = dayIndexFromStart(startDate, k);
    return n == null ? "—" : Math.max(n, 1);
  };

  // ─── LOADING ───────────────────────────────────────────────
  if (screen === "loading") return (
    <div style={{ background: BG, minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ width: 32, height: 32, border: `3px solid ${ORANGE}`, borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );

  // ─── WELCOME ───────────────────────────────────────────────
  if (screen === "welcome") return (
    <div style={{ background: BG, minHeight: "100vh", color: TEXT, fontFamily: "'Inter',system-ui,sans-serif", display: "flex", flexDirection: "column" }}>
      <div style={{ flex: 1, padding: "48px 28px 32px", display: "flex", flexDirection: "column", justifyContent: "center", maxWidth: 480, margin: "0 auto", width: "100%" }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.18em", color: ORANGE, textTransform: "uppercase", marginBottom: 16 }}>Solid 60</div>
        <h1 style={{ fontSize: 36, fontWeight: 800, lineHeight: 1.1, margin: "0 0 20px", color: TEXT }}>
          Two months.<br />No strings.<br /><span style={{ color: ORANGE }}>Just you.</span>
        </h1>
        <p style={{ fontSize: 15, color: "#888", lineHeight: 1.7, margin: "0 0 32px" }}>
          Solid 60 is a gentle reintroduction to taking care of yourself — built for people who've burned out on intense programs, who are coming back after a hard year, or who've never found a way into fitness that didn't punish them for being human.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 36 }}>
          {[
            ["No streak resets", "A bad day is just a day. Keep going."],
            ["No all-or-nothing", "Imperfect action beats perfect inaction."],
            ["No punishment", "You're not broken. You're just starting."],
            ["60 days. That's it.", "No lifetime commitments. Just two months."],
          ].map(([title, sub]) => (
            <div key={title} style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
              <div style={{ width: 18, height: 18, borderRadius: "50%", background: "#1a2e1a", border: `1.5px solid ${GREEN}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 2, fontSize: 10, color: GREEN }}>✓</div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 600, color: TEXT }}>{title}</div>
                <div style={{ fontSize: 12, color: MUTED }}>{sub}</div>
              </div>
            </div>
          ))}
        </div>
        <button onClick={() => setScreen("onboard")} style={{ background: ORANGE, border: "none", borderRadius: 14, padding: "16px 24px", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer", width: "100%" }}>
          Start my 60 days →
        </button>
        <button onClick={() => importRef.current?.click()} style={{ background: "transparent", border: `1px solid ${BORDER}`, borderRadius: 14, padding: "14px 24px", color: TEXT, fontSize: 14, fontWeight: 600, cursor: "pointer", width: "100%", marginTop: 10 }}>
          Restore from backup
        </button>
        <input ref={importRef} type="file" accept="application/json,.json" onChange={handleImport} style={{ display: "none" }} />
        {importMsg && (
          <p style={{ fontSize: 12, textAlign: "center", marginTop: 12, color: importMsg.err ? RED : GREEN }}>
            {importMsg.err || importMsg.ok}
          </p>
        )}
        {cycles.length > 0 && (
          <p style={{ fontSize: 11, color: MUTED, textAlign: "center", marginTop: 12 }}>
            {cycles.length} completed {cycles.length === 1 ? "cycle" : "cycles"} in your history on this device.
          </p>
        )}
        <p style={{ fontSize: 11, color: "#444", textAlign: "center", marginTop: 12 }}>Free. No account needed. Your data stays on your device.</p>
      </div>
    </div>
  );

  // ─── ONBOARDING ────────────────────────────────────────────
  if (screen === "onboard") return (
    <div style={{ background: BG, minHeight: "100vh", color: TEXT, fontFamily: "'Inter',system-ui,sans-serif", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "32px 28px", maxWidth: 480, margin: "0 auto" }}>
      {onboardStep === 0 && (
        <div style={{ width: "100%" }}>
          <div style={{ fontSize: 11, color: ORANGE, fontWeight: 700, letterSpacing: "0.15em", textTransform: "uppercase", marginBottom: 12 }}>Step 1 of 2</div>
          <h2 style={{ fontSize: 26, fontWeight: 800, margin: "0 0 8px" }}>What do we call you?</h2>
          <p style={{ fontSize: 14, color: MUTED, margin: "0 0 28px", lineHeight: 1.6 }}>This is your challenge. Your name goes on it.</p>
          <input
            autoFocus
            type="text"
            placeholder="Your first name"
            value={nameInput}
            onChange={e => setNameInput(e.target.value)}
            onKeyDown={e => e.key === "Enter" && nameInput.trim() && setOnboardStep(1)}
            style={{ width: "100%", background: CARD, border: `1px solid ${BORDER}`, borderRadius: 12, padding: "14px 16px", color: TEXT, fontSize: 16, outline: "none", boxSizing: "border-box", marginBottom: 16 }}
          />
          <button onClick={() => nameInput.trim() && setOnboardStep(1)} disabled={!nameInput.trim()} style={{ width: "100%", background: nameInput.trim() ? ORANGE : "#2a2a2c", border: "none", borderRadius: 12, padding: "14px 16px", color: nameInput.trim() ? "#fff" : "#444", fontSize: 15, fontWeight: 700, cursor: nameInput.trim() ? "pointer" : "default" }}>
            Continue →
          </button>
        </div>
      )}
      {onboardStep === 1 && (
        <div style={{ width: "100%" }}>
          <div style={{ fontSize: 11, color: ORANGE, fontWeight: 700, letterSpacing: "0.15em", textTransform: "uppercase", marginBottom: 12 }}>Step 2 of 2</div>
          <h2 style={{ fontSize: 26, fontWeight: 800, margin: "0 0 8px" }}>What brings you here?</h2>
          <p style={{ fontSize: 14, color: MUTED, margin: "0 0 8px", lineHeight: 1.6 }}>Optional — but it helps to name it. What are you coming back from, or moving toward?</p>
          <textarea
            placeholder="e.g. I burned out on a hard program and want to start again without the pressure..."
            value={goalInput}
            onChange={e => setGoalInput(e.target.value)}
            rows={4}
            style={{ width: "100%", background: CARD, border: `1px solid ${BORDER}`, borderRadius: 12, padding: "14px 16px", color: TEXT, fontSize: 14, outline: "none", resize: "none", boxSizing: "border-box", marginBottom: 16, lineHeight: 1.6 }}
          />
          <button onClick={finishOnboard} style={{ width: "100%", background: ORANGE, border: "none", borderRadius: 12, padding: "14px 16px", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer", marginBottom: 10 }}>
            Begin Solid 60 →
          </button>
          <button onClick={() => setOnboardStep(0)} style={{ width: "100%", background: "transparent", border: "none", color: MUTED, fontSize: 13, cursor: "pointer", padding: "8px 0" }}>← Back</button>
        </div>
      )}
    </div>
  );

  // ─── MAIN APP ──────────────────────────────────────────────
  return (
    <div style={{ background: BG, minHeight: "100vh", color: TEXT, fontFamily: "'Inter',system-ui,sans-serif", maxWidth: 480, margin: "0 auto", paddingBottom: 80 }}>

      {/* Header */}
      <div style={{ padding: "24px 20px 0" }}>
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 14 }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.16em", color: ORANGE, textTransform: "uppercase", marginBottom: 3 }}>Solid 60</div>
            <div style={{ fontSize: 26, fontWeight: 800, lineHeight: 1 }}>
              {user?.name ? `Hey, ${user.name}.` : "Day"} <span style={{ color: MUTED, fontSize: 15, fontWeight: 400 }}>{isComplete ? "Complete 🎉" : `Day ${displayDay} of 60`}</span>
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 10, color: "#555", marginBottom: 1 }}>checked in</div>
            <div style={{ fontSize: 24, fontWeight: 800, color: totalChecked > 0 ? ORANGE : "#333" }}>{totalChecked}<span style={{ fontSize: 13, color: "#444", fontWeight: 400 }}>/60</span></div>
          </div>
        </div>
        <div style={{ height: 3, background: "#1e1e20", borderRadius: 2, overflow: "hidden" }}>
          <div style={{ height: "100%", width: `${pct}%`, background: ORANGE, borderRadius: 2, transition: "width 0.8s ease" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4, fontSize: 10, color: "#444" }}>
          <span>Day 1</span><span style={{ color: ORANGE, fontWeight: 600 }}>{pct}% through</span><span>Day 60</span>
        </div>
      </div>

      {/* Persistent storage warning (e.g. photo migration could not finish) */}
      {storageIssue && (
        <div style={{ margin: "14px 20px 0", background: "#2a1010", border: `1px solid ${RED}`, borderRadius: 10, padding: "10px 13px", fontSize: 12, color: "#e0a0a0", lineHeight: 1.5 }}>
          Storage is full — some photos couldn't be moved to safe storage. Export a backup in Info and free up browser space, or new saves may fail.
        </div>
      )}

      {/* Nav */}
      <div style={{ display: "flex", margin: "18px 20px 0", background: "#151517", borderRadius: 10, padding: 3, gap: 2 }}>
        {[["today","Today"],["grid","60 Days"],["photos","Photos"],["mindset","Mindset"],["info","Info"]].map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} style={{ flex: 1, padding: "7px 2px", borderRadius: 8, border: "none", cursor: "pointer", fontSize: 11, fontWeight: 600, background: tab === id ? ORANGE : "transparent", color: tab === id ? "#fff" : "#555", transition: "all 0.15s" }}>
            {label}
          </button>
        ))}
      </div>

      <div style={{ padding: "20px 20px 0" }}>

        {/* ── TODAY (or COMPLETE) ── */}
        {tab === "today" && isComplete && (
          <div>
            <div style={{ background: "#0e1f0e", border: `1px solid #2d5a2d`, borderRadius: 14, padding: "22px 18px", marginBottom: 16, textAlign: "center" }}>
              <div style={{ fontSize: 34, marginBottom: 8 }}>🎉</div>
              <div style={{ fontSize: 22, fontWeight: 800, color: SOFTGREEN, marginBottom: 6 }}>You finished Solid 60.</div>
              <div style={{ fontSize: 13, color: "#6a9a6a", lineHeight: 1.6 }}>
                Sixty days of showing up — imperfectly, consistently. That was the whole deal, and you did it.
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 16 }}>
              {[["Days outside", totalChecked], ["Runs logged", totalRuns], ["Circuits done", totalCircuits], ["Photos taken", photos.length]].map(([l, v]) => (
                <div key={l} style={{ background: CARD, borderRadius: 10, padding: "12px 13px" }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: v > 0 ? ORANGE : "#333" }}>{v}</div>
                  <div style={{ fontSize: 11, color: "#555", marginTop: 2 }}>{l}</div>
                </div>
              ))}
            </div>

            <button onClick={() => setTab("photos")} style={{ width: "100%", background: CARD, border: `1px solid ${BORDER}`, borderRadius: 12, padding: "13px 16px", color: TEXT, fontSize: 14, fontWeight: 600, cursor: "pointer", marginBottom: 8 }}>
              📸 Look back at your {photos.length} {photos.length === 1 ? "photo" : "photos"}
            </button>
            <button onClick={exportBackup} style={{ width: "100%", background: CARD, border: `1px solid ${BORDER}`, borderRadius: 12, padding: "13px 16px", color: TEXT, fontSize: 14, fontWeight: 600, cursor: "pointer", marginBottom: 8 }}>
              ⬇ Download a full backup (photos included)
            </button>
            <button onClick={() => { setNewCycleModal(true); setBackupConfirmed(false); }} style={{ width: "100%", background: ORANGE, border: "none", borderRadius: 12, padding: "14px 16px", color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer", marginBottom: 8 }}>
              Start a new 60 days →
            </button>
            {importMsg && (
              <div style={{ fontSize: 12, color: importMsg.err ? RED : SOFTGREEN, lineHeight: 1.5, marginTop: 4 }}>
                {importMsg.err || importMsg.ok}
              </div>
            )}
          </div>
        )}

        {tab === "today" && !isComplete && (
          <div>
            <div style={{ background: CARD, borderRadius: 12, padding: "14px 16px", marginBottom: 16, borderLeft: `3px solid ${ORANGE}` }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: ORANGE, marginBottom: 4 }}>{MINDSET[mindsetIdx].title}</div>
              <div style={{ fontSize: 13, color: "#888", lineHeight: 1.55 }}>{MINDSET[mindsetIdx].body}</div>
            </div>

            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", color: "#555", textTransform: "uppercase", marginBottom: 10 }}>Today's check-ins</div>

            {[
              { f: "checkedIn", label: "Left the house", icon: "🚪", sub: "Non-negotiable daily win" },
              { f: "ran", label: "Run or walk done", icon: "🏃", sub: "Runna session ticked" },
              { f: "circuit", label: "Circuit complete", icon: "💪", sub: "Bodyweight rounds done" },
              { f: "strava", label: "Strava posted", icon: "📍", sub: "Activity logged publicly" },
            ].map(({ f, label, icon, sub }) => (
              <button key={f} onClick={() => toggleField(f)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, background: today[f] ? "#1a2e1a" : CARD, border: `1px solid ${today[f] ? "#2d5a2d" : BORDER}`, borderRadius: 12, padding: "13px 14px", marginBottom: 8, cursor: "pointer", textAlign: "left", transition: "all 0.15s" }}>
                <span style={{ fontSize: 20, width: 28, textAlign: "center" }}>{icon}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: today[f] ? SOFTGREEN : TEXT }}>{label}</div>
                  <div style={{ fontSize: 11, color: "#555", marginTop: 1 }}>{sub}</div>
                </div>
                <div style={{ width: 20, height: 20, borderRadius: "50%", border: today[f] ? "none" : `1.5px solid #333`, background: today[f] ? GREEN : "transparent", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, color: "#fff", flexShrink: 0 }}>
                  {today[f] ? "✓" : ""}
                </div>
              </button>
            ))}

            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", color: "#555", textTransform: "uppercase", margin: "20px 0 10px" }}>Log today's numbers</div>

            {[
              { f: "steps", label: "Steps", ph: "e.g. 9240", sfx: "steps" },
              { f: "energy", label: "Energy level", ph: "1 – 5", sfx: "/ 5" },
              { f: "sleep", label: "Sleep score", ph: "0 – 100", sfx: "pts" },
              { f: "rhr", label: "Resting heart rate", ph: "bpm", sfx: "bpm" },
            ].map(({ f, label, ph, sfx }) => (
              <div key={f} style={{ display: "flex", alignItems: "center", background: CARD, border: `1px solid ${BORDER}`, borderRadius: 12, padding: "11px 14px", marginBottom: 8 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 10, color: "#555", marginBottom: 3 }}>{label}</div>
                  <input type="number" placeholder={ph} value={today[f] ?? ""} onChange={e => updateData(dk, f, clampField(f, e.target.value))} style={{ background: "transparent", border: "none", outline: "none", color: TEXT, fontSize: 16, fontWeight: 600, width: "100%" }} />
                </div>
                <span style={{ fontSize: 11, color: "#444" }}>{sfx}</span>
              </div>
            ))}

            <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: 12, padding: "12px 14px", marginBottom: 8 }}>
              <div style={{ fontSize: 10, color: "#555", marginBottom: 5 }}>Notes</div>
              <textarea placeholder="How did today feel? What was hard? What worked?" value={today.notes || ""} onChange={e => updateData(dk, "notes", e.target.value)} rows={3} style={{ background: "transparent", border: "none", outline: "none", color: TEXT, fontSize: 13, width: "100%", resize: "none", lineHeight: 1.55 }} />
            </div>

            <button onClick={() => setPhotoModal(true)} style={{ width: "100%", background: CARD, border: `1px dashed #333`, borderRadius: 12, padding: "13px 14px", color: "#555", fontSize: 13, cursor: "pointer", marginBottom: 20 }}>
              {today.photo ? "📸 Progress photo saved — tap to update" : "📸 Add today's progress photo"}
            </button>

            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", color: "#555", textTransform: "uppercase", marginBottom: 10 }}>Challenge totals</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
              {[["Days outside", totalChecked], ["Runs logged", totalRuns], ["Circuits done", totalCircuits], ["Photos taken", photos.length]].map(([l, v]) => (
                <div key={l} style={{ background: CARD, borderRadius: 10, padding: "12px 13px" }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: v > 0 ? ORANGE : "#333" }}>{v}</div>
                  <div style={{ fontSize: 11, color: "#555", marginTop: 2 }}>{l}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── 60 DAYS GRID ── */}
        {tab === "grid" && (
          <div>
            <div style={{ fontSize: 13, color: MUTED, marginBottom: 16, lineHeight: 1.6 }}>Every day you check in fills a tile. This is your proof — built one day at a time.</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(10, 1fr)", gap: 5, marginBottom: 16 }}>
              {allDays.map(({ num, d, isToday, isPast }) => (
                <div key={num} style={{ aspectRatio: "1", borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 700, position: "relative", background: d.checkedIn ? ORANGE : isToday ? "#2a1a0e" : isPast ? "#1a1a1c" : "#111", border: isToday ? `1.5px solid ${ORANGE}` : "1px solid transparent", color: d.checkedIn ? "#fff" : isToday ? ORANGE : isPast ? "#333" : "#222", transition: "all 0.2s" }}>
                  {num}
                  {d.ran && !d.checkedIn && <div style={{ position: "absolute", bottom: 2, right: 2, width: 4, height: 4, borderRadius: "50%", background: GREEN }} />}
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 14, fontSize: 11, color: "#555", marginBottom: 24, flexWrap: "wrap" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 5 }}><span style={{ width: 10, height: 10, borderRadius: 2, background: ORANGE, display: "inline-block" }} />Checked in</span>
              <span style={{ display: "flex", alignItems: "center", gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: "50%", background: GREEN, display: "inline-block" }} />Run done</span>
              <span style={{ display: "flex", alignItems: "center", gap: 5 }}><span style={{ width: 10, height: 10, borderRadius: 2, border: `1.5px solid ${ORANGE}`, display: "inline-block" }} />Today</span>
            </div>

            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", color: "#555", textTransform: "uppercase", marginBottom: 10 }}>Your weekly template</div>
            {WEEKLY.map((w, i) => (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 13px", background: CARD, borderRadius: 10, marginBottom: 6 }}>
                <div style={{ width: 30, fontSize: 12, fontWeight: 700, color: w.type === "rest" ? "#444" : w.type === "recovery" ? "#555" : ORANGE, flexShrink: 0 }}>{w.day}</div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, color: TEXT, fontWeight: 500 }}>{w.location}</div>
                  <div style={{ fontSize: 11, color: "#555", marginTop: 1 }}>{w.activity}</div>
                </div>
                {w.type === "early" && <span style={{ fontSize: 9, background: "#2a1a0e", color: ORANGE, padding: "2px 6px", borderRadius: 4, fontWeight: 700 }}>AM</span>}
                {w.type === "evening" && <span style={{ fontSize: 9, background: "#1a1a2e", color: "#7b9fff", padding: "2px 6px", borderRadius: 4, fontWeight: 700 }}>PM</span>}
                {w.type === "recovery" && <span style={{ fontSize: 9, background: CARD, color: "#555", padding: "2px 6px", borderRadius: 4, fontWeight: 700 }}>REC</span>}
                {w.type === "rest" && <span style={{ fontSize: 9, background: CARD, color: "#444", padding: "2px 6px", borderRadius: 4, fontWeight: 700 }}>OFF</span>}
              </div>
            ))}
          </div>
        )}

        {/* ── PHOTOS ── */}
        {tab === "photos" && (
          <div>
            <div style={{ fontSize: 13, color: MUTED, marginBottom: 16, lineHeight: 1.6 }}>Progress photos are for you — not anyone else. The camera tells a longer story than any single shot.</div>
            {!isComplete && (
              <button onClick={() => setPhotoModal(true)} style={{ width: "100%", background: ORANGE, border: "none", borderRadius: 12, padding: "13px 16px", color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer", marginBottom: 20 }}>+ Add today's photo</button>
            )}
            {photos.length === 0 ? (
              <div style={{ textAlign: "center", padding: "40px 0", color: "#444", fontSize: 13, lineHeight: 1.7 }}>
                No photos yet.<br />Take your first one today.<br />
                <span style={{ fontSize: 11, color: "#333", marginTop: 6, display: "block" }}>You'll be glad you did on day 60.</span>
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                {photos.map(([k, url]) => (
                  <div key={k} style={{ position: "relative", borderRadius: 12, overflow: "hidden", aspectRatio: "3/4", background: CARD }}>
                    <img src={url} alt={`Day progress`} style={{ width: "100%", height: "100%", objectFit: "cover", filter: data[k]?.photoBlur ? "blur(18px) brightness(0.65)" : "none", transform: data[k]?.photoBlur ? "scale(1.1)" : "none" }} />
                    <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, padding: "8px 10px", background: "linear-gradient(transparent,rgba(0,0,0,0.85))", fontSize: 11, color: "#ccc" }}>
                      Day {photoDay(k)} · {k}
                      {data[k]?.photoBlur && <span style={{ marginLeft: 6, fontSize: 10, color: ORANGE }}>blurred</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── MINDSET ── */}
        {tab === "mindset" && (
          <div>
            <div style={{ fontSize: 13, color: MUTED, marginBottom: 20, lineHeight: 1.6 }}>These aren't affirmations. They're reframes — small shifts in how you see what's happening.</div>
            {MINDSET.map((m, i) => (
              <div key={i} style={{ background: CARD, borderRadius: 14, padding: "16px 17px", marginBottom: 10, borderLeft: i === mindsetIdx ? `3px solid ${ORANGE}` : "3px solid transparent" }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: TEXT, marginBottom: 5, lineHeight: 1.3 }}>{m.title}</div>
                <div style={{ fontSize: 13, color: "#777", lineHeight: 1.6 }}>{m.body}</div>
                {i === mindsetIdx && <div style={{ fontSize: 9, color: ORANGE, marginTop: 8, fontWeight: 700, letterSpacing: "0.1em" }}>TODAY'S MESSAGE</div>}
              </div>
            ))}
            <div style={{ background: "#0a1a0a", border: `1px solid #1e3a1e`, borderRadius: 14, padding: "18px 17px", marginTop: 6 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: SOFTGREEN, marginBottom: 8 }}>The Solid 60 promise</div>
              <div style={{ fontSize: 13, color: "#4a7a4a", lineHeight: 1.7 }}>
                This isn't 75 Hard. No punishment for a bad day. No starting over. No all-or-nothing.<br /><br />
                Just 60 days of you choosing — imperfectly, consistently — to move your life in the direction you want it to go.<br /><br />
                <span style={{ color: SOFTGREEN, fontWeight: 600 }}>That's the whole deal. You're already doing it.</span>
              </div>
            </div>
          </div>
        )}

        {/* ── INFO ── */}
        {tab === "info" && (
          <div>
            <div style={{ background: "#1a0e0a", border: `1px solid #3a2010`, borderRadius: 14, padding: "16px 17px", marginBottom: 16 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: ORANGE, marginBottom: 6 }}>⚠ About your data</div>
              <div style={{ fontSize: 13, color: "#aa7755", lineHeight: 1.65 }}>
                Your Solid 60 data — check-ins, photos, notes, and logs — is stored <strong style={{ color: "#cc9966" }}>only on this device, in this browser</strong>.<br /><br />
                If you clear your browser data, uninstall the app, or switch to a different browser or device, your data will be lost. There are no cloud backups in this version.<br /><br />
                <strong style={{ color: "#cc9966" }}>To protect your data:</strong> download a backup below regularly, and use the same browser consistently.
              </div>
            </div>

            <div style={{ background: CARD, borderRadius: 14, padding: "16px 17px", marginBottom: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: TEXT, marginBottom: 6 }}>Backup &amp; move</div>
              <div style={{ fontSize: 12, color: MUTED, lineHeight: 1.6, marginBottom: 12 }}>
                One JSON file with everything — logs, notes and photos. Restore it here or on another device to pick up where you left off.
              </div>
              <button onClick={exportBackup} style={{ width: "100%", background: ORANGE, border: "none", borderRadius: 10, padding: "12px 16px", color: "#fff", fontSize: 13, fontWeight: 700, cursor: "pointer", marginBottom: 8 }}>
                ⬇ Download backup
              </button>
              <button onClick={() => importRef.current.click()} style={{ width: "100%", background: "#2a2a2c", border: "none", borderRadius: 10, padding: "12px 16px", color: TEXT, fontSize: 13, cursor: "pointer" }}>
                ↑ Restore from backup…
              </button>
              <input ref={importRef} type="file" accept="application/json,.json" onChange={handleImport} style={{ display: "none" }} />
              {importMsg && (
                <div style={{ fontSize: 12, color: importMsg.err ? RED : SOFTGREEN, lineHeight: 1.5, marginTop: 10 }}>
                  {importMsg.err ? `⚠ ${importMsg.err}` : `✓ ${importMsg.ok}`}
                </div>
              )}
            </div>

            <div style={{ background: CARD, borderRadius: 14, padding: "16px 17px", marginBottom: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: TEXT, marginBottom: 10 }}>Your challenge</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {[
                  ["Name", user?.name || "—"],
                  ["Started", startDate ? new Date(startDate).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "—"],
                  ["Current day", isComplete ? `Complete (day ${currentDay})` : `Day ${currentDay} of 60`],
                  ["Days checked in", `${totalChecked} / 60`],
                  ["Runs logged", totalRuns],
                  ["Circuits done", totalCircuits],
                ].map(([label, val]) => (
                  <div key={label} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, borderBottom: `1px solid ${BORDER}`, paddingBottom: 8 }}>
                    <span style={{ color: MUTED }}>{label}</span>
                    <span style={{ color: TEXT, fontWeight: 500 }}>{val}</span>
                  </div>
                ))}
              </div>
            </div>

            {cycles.length > 0 && (
              <div style={{ background: CARD, borderRadius: 14, padding: "16px 17px", marginBottom: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: TEXT, marginBottom: 10 }}>Past cycles</div>
                {cycles.map((c, i) => (
                  <div key={i} style={{ fontSize: 12, color: "#888", borderBottom: i < cycles.length - 1 ? `1px solid ${BORDER}` : "none", paddingBottom: 8, marginBottom: 8, lineHeight: 1.6 }}>
                    <strong style={{ color: TEXT }}>{c.name || "Solid 60"}</strong> — started {new Date(c.started).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}<br />
                    {c.checkedIn} check-ins · {c.ran} runs · {c.circuits} circuits · {c.photos} photos
                  </div>
                ))}
              </div>
            )}

            {user?.goal && (
              <div style={{ background: CARD, borderRadius: 14, padding: "16px 17px", marginBottom: 12 }}>
                <div style={{ fontSize: 11, color: MUTED, marginBottom: 6, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em" }}>Why you started</div>
                <div style={{ fontSize: 13, color: "#888", lineHeight: 1.65, fontStyle: "italic" }}>"{user.goal}"</div>
              </div>
            )}

            <div style={{ background: CARD, borderRadius: 14, padding: "16px 17px", marginBottom: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: TEXT, marginBottom: 10 }}>What is Solid 60?</div>
              <div style={{ fontSize: 13, color: "#777", lineHeight: 1.7 }}>
                Solid 60 is a 60-day gentle reintroduction to taking care of yourself — built for people who've burned out on intense programs, who are coming back after a hard year, or who've never found a way into fitness that didn't punish them for being human.<br /><br />
                It's not about transformation. It's not about perfection. It's about two months of showing up — imperfectly, consistently — and discovering that the all-or-nothing story you've been telling yourself about fitness was never true.<br /><br />
                <span style={{ color: SOFTGREEN }}>No streak resets. No starting over. No punishment for a bad day.</span>
              </div>
            </div>

            <button onClick={() => { if (window.confirm("Reset all your Solid 60 data on this device? Only Solid 60's own keys are removed; other site data is untouched. This cannot be undone.")) { resetOwned(localStorage); window.location.reload(); } }} style={{ width: "100%", background: "transparent", border: `1px solid #3a1a1a`, borderRadius: 12, padding: "12px 16px", color: "#aa4444", fontSize: 13, cursor: "pointer", marginTop: 8 }}>
              Reset challenge data
            </button>
          </div>
        )}
      </div>

      {/* Photo modal */}
      {photoModal && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.92)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 100 }}>
          <div style={{ background: "#1a1a1c", borderRadius: 16, padding: 22, width: "100%", maxWidth: 380 }}>
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>Progress photo</div>
            <div style={{ fontSize: 12, color: "#555", marginBottom: 18, lineHeight: 1.5 }}>Shrunk to fit your device storage. Stored on this device only. Never shared.</div>
            {photoPreview ? (
              <div style={{ position: "relative", borderRadius: 10, overflow: "hidden", marginBottom: 14, aspectRatio: "3/4", background: "#111" }}>
                <img src={photoPreview} alt="Preview" style={{ width: "100%", height: "100%", objectFit: "cover", filter: blurFace ? "blur(20px) brightness(0.65)" : "none", transform: blurFace ? "scale(1.1)" : "none" }} />
              </div>
            ) : (
              <div onClick={() => fileRef.current.click()} style={{ border: `1.5px dashed #333`, borderRadius: 10, padding: "36px 20px", textAlign: "center", marginBottom: 14, cursor: "pointer", color: "#555", fontSize: 13 }}>
                {photoBusy ? "Preparing…" : "Tap to choose a photo"}
              </div>
            )}
            <input ref={fileRef} type="file" accept="image/*" onChange={handlePhoto} style={{ display: "none" }} />
            {!photoPreview && <button onClick={() => fileRef.current.click()} style={{ width: "100%", background: "#2a2a2c", border: "none", borderRadius: 10, padding: 12, color: TEXT, fontSize: 14, cursor: "pointer", marginBottom: 12 }}>Choose photo</button>}
            <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 13px", background: "#111", borderRadius: 10, marginBottom: 14, cursor: "pointer" }} onClick={() => setBlurFace(!blurFace)}>
              <div style={{ width: 34, height: 19, borderRadius: 10, background: blurFace ? ORANGE : "#333", position: "relative", transition: "background 0.2s", flexShrink: 0 }}>
                <div style={{ position: "absolute", top: 2, left: blurFace ? 17 : 2, width: 15, height: 15, borderRadius: "50%", background: "#fff", transition: "left 0.2s" }} />
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Blur photo</div>
                <div style={{ fontSize: 11, color: "#555" }}>{blurFace ? "Whole image blurred in the gallery" : "Full photo visible"}</div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => { setPhotoModal(false); setPhotoPreview(null); }} style={{ flex: 1, background: "#2a2a2c", border: "none", borderRadius: 10, padding: 12, color: "#888", fontSize: 14, cursor: "pointer" }}>Cancel</button>
              <button onClick={savePhoto} disabled={!photoPreview || photoBusy} style={{ flex: 2, background: photoPreview ? ORANGE : "#2a2a2c", border: "none", borderRadius: 10, padding: 12, color: photoPreview ? "#fff" : "#444", fontSize: 14, fontWeight: 700, cursor: photoPreview ? "pointer" : "default" }}>Save photo</button>
            </div>
          </div>
        </div>
      )}

      {/* New-cycle confirmation */}
      {newCycleModal && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.92)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, zIndex: 100 }}>
          <div style={{ background: "#1a1a1c", borderRadius: 16, padding: 22, width: "100%", maxWidth: 380 }}>
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Start a new 60 days?</div>
            <div style={{ fontSize: 13, color: "#888", lineHeight: 1.65, marginBottom: 14 }}>
              Your finished challenge's totals stay in your history. Its detailed logs, notes and photos are <strong style={{ color: TEXT }}>removed from this device</strong> to make room — download a backup first if you want to keep them.
            </div>
            <button onClick={exportBackup} style={{ width: "100%", background: "#2a2a2c", border: "none", borderRadius: 10, padding: 12, color: TEXT, fontSize: 13, cursor: "pointer", marginBottom: 12 }}>
              ⬇ Download backup first
            </button>
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "#111", borderRadius: 10, marginBottom: 14, cursor: "pointer" }} onClick={() => setBackupConfirmed(!backupConfirmed)}>
              <div style={{ width: 18, height: 18, borderRadius: 4, border: `1.5px solid ${backupConfirmed ? ORANGE : "#444"}`, background: backupConfirmed ? ORANGE : "transparent", color: "#fff", fontSize: 12, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                {backupConfirmed ? "✓" : ""}
              </div>
              <div style={{ fontSize: 12, color: "#999", lineHeight: 1.4 }}>I have a backup, or I don't need one.</div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => setNewCycleModal(false)} style={{ flex: 1, background: "#2a2a2c", border: "none", borderRadius: 10, padding: 12, color: "#888", fontSize: 14, cursor: "pointer" }}>Cancel</button>
              <button onClick={startNewCycle} disabled={!backupConfirmed} style={{ flex: 2, background: backupConfirmed ? ORANGE : "#2a2a2c", border: "none", borderRadius: 10, padding: 12, color: backupConfirmed ? "#fff" : "#444", fontSize: 14, fontWeight: 700, cursor: backupConfirmed ? "pointer" : "default" }}>
                Start new cycle
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Data warning popup */}
      {dataWarning && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.88)", display: "flex", alignItems: "flex-end", justifyContent: "center", padding: 20, zIndex: 200 }}>
          <div style={{ background: "#1a1a1c", borderRadius: 18, padding: 24, width: "100%", maxWidth: 440, marginBottom: 10 }}>
            <div style={{ fontSize: 18, fontWeight: 800, marginBottom: 8 }}>Before you start</div>
            <div style={{ fontSize: 13, color: "#888", lineHeight: 1.7, marginBottom: 20 }}>
              Your data is stored <strong style={{ color: TEXT }}>only on this device</strong>, in this browser. Nothing goes to a server.<br /><br />
              This means if you clear your browser data or switch devices, your progress won't carry over unless you download a backup from the Info tab.<br /><br />
              <span style={{ color: ORANGE }}>Use the same browser consistently and download a backup now and then to keep your data safe.</span>
            </div>
            <button onClick={() => setDataWarning(false)} style={{ width: "100%", background: ORANGE, border: "none", borderRadius: 12, padding: "14px 16px", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>
              Got it — let's go
            </button>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div style={{ position: "fixed", bottom: 92, left: "50%", transform: "translateX(-50%)", background: toast.error ? RED : ORANGE, color: "#fff", padding: "9px 18px", borderRadius: 20, fontSize: 13, fontWeight: 600, zIndex: 300, maxWidth: "90vw", textAlign: "center" }}>
          {toast.msg}
        </div>
      )}

      {/* Footer */}
      <div style={{ position: "fixed", bottom: 0, left: "50%", transform: "translateX(-50%)", width: "100%", maxWidth: 480, background: "#0a0a0b", borderTop: `1px solid ${BORDER}`, padding: "11px 20px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ fontSize: 10, color: "#333" }}>Solid 60</div>
        <div style={{ fontSize: 10, color: "#333" }}>{totalChecked}/60 days</div>
        <div style={{ fontSize: 10, color: ORANGE, fontWeight: 600 }}>{pct}% in</div>
      </div>
    </div>
  );
}
