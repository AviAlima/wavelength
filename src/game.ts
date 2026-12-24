import { initializeApp } from "firebase/app";
import { getFirestore, initializeFirestore, doc, setDoc, updateDoc, getDoc, deleteDoc, onSnapshot, serverTimestamp, deleteField } from "firebase/firestore";
import { firebaseConfig } from "./firebase-config.js";
import { pointsFor, startGameTransaction, nextRoundTransaction, continueTransaction, startCollectiveTransaction, skipSetupTransaction, setupDoneTransaction, guessTurnTransaction, reviewSkipTransaction, allCluesDone, setupQList, MAX_SKIPS, DEFAULT_QUESTIONS_PER_ROUND, type RoomData, type SetupItem } from "./game-logic.js";
import { CATEGORIES, SPECTRA_BY_CATEGORY, CATEGORY_HE } from "./spectra.js";
import { getLang, setLang, t, langLabel, applyStaticLang } from "./i18n.js";
import { fx, unlockAudio, isMuted, setMuted, reducedMotion, replay, countUp, confetti } from "./fx.js";

const VERSION = "1.18.0";
document.getElementById("version")!.textContent = VERSION;

applyStaticLang();

const app = initializeApp(firebaseConfig);
const db = initializeFirestore(app, { experimentalForceLongPolling: true });

const $ = (id: string): HTMLElement => document.getElementById(id)!;

const langBtn = (id: string) => $(id) as HTMLButtonElement;
const syncLangBtns = () => {
  langBtn("lang-he").classList.toggle("active", getLang() === "he");
  langBtn("lang-en").classList.toggle("active", getLang() === "en");
};
syncLangBtns();
langBtn("lang-he").addEventListener("click", () => { setLang("he"); afterLangChange(); });
langBtn("lang-en").addEventListener("click", () => { setLang("en"); afterLangChange(); });

const afterLangChange = () => {
  applyStaticLang();
  syncLangBtns();
  if (catListBuilt) buildCatList();
  syncSoundBtns();
  if (roomData) render();
};

/* ---------- touch and sound feedback ---------- */

const soundBtns = document.querySelectorAll<HTMLButtonElement>(".sound-btn");
const syncSoundBtns = () => soundBtns.forEach((b) => {
  b.textContent = isMuted() ? "🔇" : "🔊";
  b.setAttribute("aria-label", isMuted() ? t("Turn sound on", "הפעלת צלילים") : t("Mute sound", "השתקת צלילים"));
});
syncSoundBtns();
soundBtns.forEach((b) => b.addEventListener("click", () => {
  setMuted(!isMuted());
  unlockAudio();
  syncSoundBtns();
}));

document.addEventListener("pointerdown", (e) => {
  unlockAudio();
  if ((e.target as Element).closest("button:not(:disabled)")) fx.tap();
});
document.addEventListener("click", unlockAudio);

/** Run a button's action once: it shows as busy right away and ignores repeat taps until done. */
const act = async (btn: HTMLElement, fn: () => Promise<unknown>) => {
  if (btn.classList.contains("busy")) return;
  btn.classList.add("busy");
  try { await fn(); }
  catch (e) { alert(t("Failed: ", "שגיאה: ") + (e as Error).message); }
  finally { btn.classList.remove("busy"); }
};
const onTap = (id: string, fn: () => Promise<unknown>) => $(id).addEventListener("click", () => act($(id), fn));

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const makeCode = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c = "";
  for (let i = 0; i < 5; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
};

const COLORS = ["#38bdf8", "#f472b6", "#a78bfa", "#fbbf24", "#34d399", "#fb7185"];

const freshId = () => uid();
let myPlayerId: string | null = sessionStorage.getItem("wave_player_id");

let roomCode: string | null = null;
let roomData: RoomData | null = null;
let unsub: (() => void) | null = null;
let draftGuess = 50;
let resetRoundN = 0;
let draftClues: Record<string, string> = {};
let draftGuesses: Record<string, number> = {};
let setupDoneFired = false;
let guessTurnFired = false;
let lastTurn = "";
let lastSetupStart = 0;
let seenAnswer: string | null = null;
let revealUntil = 0;
let shownRound = "";
let shownSummary = "";
let shownPlayers = "";

const ref = () => doc(db, "rooms", roomCode!);
const screens: Record<string, HTMLElement> = { home: $("screen-home"), cats: $("screen-cats"), lobby: $("screen-lobby"), game: $("screen-game"), collect: $("screen-collect"), summary: $("screen-summary") };
const show = (name: string) => {
  if (!screens[name].hidden) return;
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
  resetView();
  window.scrollTo(0, 0);
};
const setPos = (el: HTMLElement, val: number) => { el.style.left = `${val}%`; };

/* ---------- home ---------- */

const nickInput = $("nick-input") as HTMLInputElement;
nickInput.value = localStorage.getItem("wave_nick") || "";
nickInput.addEventListener("input", () => {
  localStorage.setItem("wave_nick", nickInput.value.trim());
  if (nickInput.value.trim()) {
    $("nick-error").hidden = true;
    nickInput.classList.remove("input-error");
  }
});

const requireName = (): boolean => {
  if (nickInput.value.trim()) {
    $("nick-error").hidden = true;
    nickInput.classList.remove("input-error");
    return true;
  }
  $("nick-error").hidden = false;
  nickInput.classList.add("input-error");
  nickInput.focus();
  return false;
};

const myName = () => nickInput.value.trim();

const catLabel = (c: string): string => (getLang() === "he" ? CATEGORY_HE[c] ?? c : c);

let catListBuilt = false;

function buildCatList() {
  const list = $("cat-list");
  list.innerHTML = "";
  CATEGORIES.forEach((c) => {
    const n = SPECTRA_BY_CATEGORY[c].length;
    const label = document.createElement("label");
    label.className = "cat-option";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = c;
    cb.checked = true;
    label.append(cb, document.createTextNode(`${catLabel(c)} (${n})`));
    list.append(label);
  });
}

function showCatScreen() {
  if (!requireName()) return;
  show("cats");
  if (catListBuilt) return;
  catListBuilt = true;
  buildCatList();
}

$("btn-create").addEventListener("click", showCatScreen);
$("btn-back-cats").addEventListener("click", () => show("home"));
onTap("btn-create-cats", async () => {
  const cats = Array.from(document.querySelectorAll<HTMLInputElement>("#cat-list input:checked")).map((i) => i.value);
  await createRoom(cats);
});

async function createRoom(categories: string[]) {
  if (!requireName()) return;
  const code = makeCode();
  try {
    const id = freshId();
    sessionStorage.setItem("wave_player_id", id);
    myPlayerId = id;
    await setDoc(doc(db, "rooms", code), {
      code,
      createdAt: serverTimestamp(),
      host: id,
      players: { [id]: { id, name: myName(), color: COLORS[0] } },
      phase: "lobby",
      score: 0,
      questionsPerRound: 6,
      collective: true,
      categories,
      round: null,
    });
    openRoom(code);
  } catch (err) {
    alert(t("Could not create room. Did you paste your Firebase config in src/firebase-config.ts? ", "לא הצלחנו ליצור חדר. הדבקתם את קונפיג הפיירבייס ב-src/firebase-config.ts? ") + (err as Error).message);
  }
}

async function joinRoom() {
  if (!requireName()) return;
  const code = ($("join-input") as HTMLInputElement).value.trim().toUpperCase();
  if (!code) return;
  try {
    const snap = await getDoc(doc(db, "rooms", code));
    if (!snap.exists()) { alert(t("Room not found", "החדר לא נמצא")); return; }
    const data = snap.data() as RoomData;
    const pids = Object.keys(data.players);
    if (data.phase !== "lobby") {
      if (myPlayerId && pids.includes(myPlayerId)) { openRoom(code); return; }
      alert(t("The game already started", "המשחק כבר התחיל"));
      return;
    }
    if (myPlayerId && pids.includes(myPlayerId)) {
      openRoom(code);
      return;
    }
    if (pids.length >= 2) { alert(t("Room is full", "החדר מלא")); return; }
    const id = freshId();
    sessionStorage.setItem("wave_player_id", id);
    myPlayerId = id;
    await updateDoc(doc(db, "rooms", code), {
      [`players.${id}`]: { id, name: myName(), color: COLORS[pids.length] },
    });
    openRoom(code);
  } catch (err) { alert(t("Could not join: ", "לא הצלחנו להצטרף: ") + (err as Error).message); }
}

function openRoom(code: string) {
  roomCode = code;
  if (unsub) unsub();
  unsub = onSnapshot(doc(db, "rooms", code), { includeMetadataChanges: true }, (snap) => {
    if (!snap.exists()) {
      alert(t("The party was closed by the other player", "המשחק נסגר על ידי השחקן השני"));
      leaveRoom();
      return;
    }
    roomData = snap.data() as RoomData;
    setSync(!!(snap.metadata.hasPendingWrites || snap.metadata.fromCache));
    if (roomData.setup && roomData.setup.startedAt !== lastSetupStart) {
      lastSetupStart = roomData.setup.startedAt;
      setupDoneFired = false;
      guessTurnFired = false;
      lastTurn = "";
      draftClues = {};
      draftGuesses = {};
    }
    trackAnswer(roomData);
    render();
  });
}

const setSync = (warn: boolean) => {
  $("sync-dot").classList.toggle("warn", warn);
};

async function leaveRoom() {
  if (roomCode && roomData) {
    try {
      const isHost = roomData.host === myPlayerId;
      if (roomData.phase === "lobby") {
        if (isHost) {
          await deleteDoc(ref());
        } else {
          await updateDoc(ref(), { [`players.${myPlayerId}`]: deleteField() });
          if (Object.keys(roomData.players).filter((p) => p !== myPlayerId).length === 0) {
            await deleteDoc(ref());
          }
        }
      } else {
        await deleteDoc(ref());
      }
    } catch (e) { /* ignore */ }
  }
  sessionStorage.removeItem("wave_player_id");
  myPlayerId = null;
  if (unsub) unsub();
  roomCode = null;
  roomData = null;
  unsub = null;
  draftClues = {};
  draftGuesses = {};
  setupDoneFired = false;
  guessTurnFired = false;
  lastTurn = "";
  lastSetupStart = 0;
  seenAnswer = null;
  revealUntil = 0;
  shownRound = "";
  shownSummary = "";
  shownPlayers = "";
  show("home");
}

$("btn-copy").addEventListener("click", async () => {
  if (!roomData) return;
  try {
    await navigator.clipboard.writeText(roomData.code);
    $("btn-copy").textContent = t("Copied ✓", "הועתק ✓");
    setTimeout(applyStaticLang, 1400);
  }
  catch { prompt(t("Party code:", "קוד משחק:"), roomData.code); }
});

($("join-input") as HTMLInputElement).addEventListener("keydown", (e) => { if (e.key === "Enter") $("btn-join").click(); });
onTap("btn-join", joinRoom);

const confirmLeave = () => {
  if (!roomCode) return;
  if (roomData?.phase === "lobby") {
    $("leave-confirm-text").textContent = t("You'll leave the party and it will close for everyone.", "אם תעזוב המשחק ייסגר לכולם.");
  } else {
    $("leave-confirm-text").textContent = t("Your spot will be freed and the party will close for everyone.", "המקום שלך יתפנה והמשחק ייסגר לכולם.");
  }
  $("leave-confirm").hidden = false;
};
$("btn-leave").addEventListener("click", confirmLeave);
$("btn-leave-game").addEventListener("click", confirmLeave);
$("btn-end").addEventListener("click", confirmLeave);
$("btn-stay").addEventListener("click", () => { $("leave-confirm").hidden = true; });
$("btn-confirm-leave").addEventListener("click", () => {
  $("leave-confirm").hidden = true;
  leaveRoom();
});

($("qpr-input") as HTMLInputElement).addEventListener("change", async () => {
  const inp = $("qpr-input") as HTMLInputElement;
  let v = parseInt(inp.value, 10);
  if (isNaN(v)) v = DEFAULT_QUESTIONS_PER_ROUND;
  v = Math.max(1, Math.min(20, v));
  inp.value = String(v);
  if (!roomCode) return;
  try { await updateDoc(ref(), { questionsPerRound: v }); } catch (e) { alert(t("Failed: ", "שגיאה: ") + (e as Error).message); }
});

($("collective-toggle") as HTMLInputElement).addEventListener("change", async () => {
  if (!roomCode) return;
  const v = ($("collective-toggle") as HTMLInputElement).checked;
  try { await updateDoc(ref(), { collective: v }); } catch (e) { alert(t("Failed: ", "שגיאה: ") + (e as Error).message); }
});

/* ---------- render ---------- */

function render() {
  if (!roomData) return;
  if (roomData.phase === "lobby") renderLobby();
  else if (roomData.collective && roomData.phase === "setup") renderCollect();
  else if (roomData.collective && roomData.phase === "guess") renderGuess();
  else if (roomData.collective && roomData.phase === "reveal") renderReveal();
  else if (roomData.phase === "summary") renderSummary();
  else renderGame();
  if (roomData.phase === "setup" && allCluesDone(roomData) && !setupDoneFired) {
    setupDoneFired = true;
    setTimeout(() => {
      if (roomData?.phase !== "setup") { setupDoneFired = false; return; }
      setupDoneTransaction(db, ref()).then((ok) => {
        if (!ok) setupDoneFired = false;
      }).catch((err) => { setupDoneFired = false; alert(t("Failed to start the guessing stage: ", "שגיאה בשלב הניחושים: ") + (err as Error).message); });
    }, 900);
  }
  if (roomData.collective && roomData.phase === "guess" && roomData.setup) {
    const turn = roomData.setup.turn;
    if (turn !== lastTurn) { lastTurn = turn; guessTurnFired = false; }
    if (turnTargetsDone(roomData) && revealElapsed() && !guessTurnFired) {
      guessTurnFired = true;
      guessTurnTransaction(db, ref()).then((ok) => {
        if (!ok) guessTurnFired = false;
      }).catch((err) => { guessTurnFired = false; alert(t("Failed to switch turn: ", "שגיאה במעבר תור: ") + (err as Error).message); });
    }
  }
}

const REVEAL_MS = 4000;

/* questions are answered in order, so the last answered one is the latest */
const latestAnswer = (d: RoomData): { key: string; it: SetupItem } | null => {
  const last = Object.entries(d.setup?.q ?? {}).filter(([, it]) => it.answer != null).pop();
  return last ? { key: last[0], it: last[1] } : null;
};

/* timed from when this device saw the answer, because the two phones' clocks can disagree */
const trackAnswer = (d: RoomData) => {
  const latest = latestAnswer(d);
  const id = latest ? `${d.setup!.startedAt}:${latest.key}` : "";
  if (id === seenAnswer) return;
  revealUntil = seenAnswer === null || !id ? 0 : Date.now() + REVEAL_MS;
  seenAnswer = id;
};

const revealElapsed = (): boolean => Date.now() >= revealUntil;

const turnTargetsDone = (d: RoomData): boolean => {
  const st = d.setup;
  if (!st || !st.turn) return false;
  const items = Object.values(st.q);
  const next = items.find((it) => it.answer == null);
  if (!next) return true;
  const pids = Object.keys(d.players);
  return st.turn !== pids.find((p) => p !== next.by)!;
};

function renderLobby() {
  show("lobby");
  $("lobby-code").textContent = roomData!.code;
  const players = Object.values(roomData!.players);
  const n = players.length;
  const known = shownPlayers.split(",");
  const playersKey = [getLang(), ...players.map((p) => p.id)].join(",");
  if (playersKey !== shownPlayers) {
    $("lobby-players").replaceChildren(...players.map((p) => {
      const row = document.createElement("div");
      row.className = "player-row" + (known.includes(p.id) ? "" : " enter");
      const dot = document.createElement("span");
      dot.className = "dot";
      dot.style.background = p.color;
      row.append(dot, document.createTextNode(`${p.name}${p.id === myPlayerId ? t(" (you)", " (אתה)") : ""}`));
      return row;
    }));
    if (shownPlayers && n >= known.length) fx.join();
    shownPlayers = playersKey;
  }
  const isHost = roomData!.host === myPlayerId;
  console.log("[renderLobby]", { isHost, myPlayerId: (myPlayerId ?? "null").slice(0, 4), host: (roomData!.host ?? "").slice(0, 4), wrapHidden: $("collective-wrap").hidden });
  const start = $("btn-start") as HTMLButtonElement;
  start.hidden = !isHost;
  start.disabled = n < 2;
  start.textContent = n < 2 ? t(`Start game (${n}/2 players)`, `התחל משחק (${n}/2 שחקנים)`) : t("Start game", "התחל משחק");
  $("lobby-waiting").hidden = n >= 2;
  $("lobby-note").hidden = isHost || n < 2;
  const qpr = roomData!.questionsPerRound ?? DEFAULT_QUESTIONS_PER_ROUND;
  if (isHost) {
    $("qpr-wrap").hidden = false;
    $("lobby-qpr").hidden = true;
    const inp = $("qpr-input") as HTMLInputElement;
    if (document.activeElement !== inp) inp.value = String(qpr);
  } else {
    $("qpr-wrap").hidden = true;
    $("lobby-qpr").hidden = false;
    $("lobby-qpr").textContent = t(`Questions per round: ${qpr}`, `שאלות בסיבוב: ${qpr}`);
  }
  const cats = roomData!.categories?.length ? roomData!.categories : null;
  $("lobby-cats").textContent = cats
    ? t(`Spectra: ${cats.join(", ")}`, `ספקטרומים: ${cats.map(catLabel).join(", ")}`)
    : t("Spectra: random (all categories)", "ספקטרומים: אקראי (כל הקטגוריות)");
  const collective = roomData!.collective ?? true;
  if (isHost) {
    const toggle = $("collective-toggle") as HTMLInputElement;
    if (document.activeElement !== toggle) toggle.checked = collective;
    $("collective-wrap").hidden = false;
    $("lobby-collective").hidden = true;
  } else {
    $("collective-wrap").hidden = true;
    $("lobby-collective").hidden = false;
    $("lobby-collective").textContent = collective
      ? t("Answering: all spectra up front — each player sees the secret target and writes clues, then you guess each other's targets", "מענה: כל הספקטרומים מראש — כל שחקן רואה את המטרה הסודית וכותב רמזים, ואז מנחשים זה את המטרות של זה")
      : t("Answering: one question at a time", "מענה: שאלה אחת בכל פעם");
  }
}

function renderSummary() {
  show("summary");
  const d = roomData!;
  const qpr = d.questionsPerRound ?? DEFAULT_QUESTIONS_PER_ROUND;
  const n = d.collective ? (d.setup ? Object.values(d.setup.q).length : 0) : (d.round?.n ?? 0);
  const group = d.collective ? (d.group ?? 1) : Math.max(1, Math.ceil(n / qpr));
  $("summary-title").textContent = t(`Round ${group} complete!`, `סיבוב ${group} הסתיים!`);
  $("summary-round").textContent = t(`${n} questions played, +${d.roundScore ?? 0} points this round`, `${n} שאלות הושלמו, +${d.roundScore ?? 0} נקודות בסיבוב הזה`);
  $("summary-total").textContent = t(`Total score: ${d.score}`, `ניקוד כולל: ${d.score}`);
  const isHost = d.host === myPlayerId;
  $("btn-continue").hidden = !isHost;
  $("summary-wait").hidden = isHost;
  const key = `${group}:${n}`;
  if (key === shownSummary) return;
  shownSummary = key;
  const won = d.roundScore ?? 0;
  countUp($("summary-hero"), won, (v) => `+${v}`, 1000);
  replay($("summary-hero"), "pop");
  fx.fanfare();
  const played = d.collective ? n : qpr;
  if (played && won / played >= 2) confetti($("summary-hero"), 70);
}

/* ---------- game ---------- */

onTap("btn-start", async () => {
  if (!roomData) return;
  if (roomData.collective) await startCollectiveTransaction(db, ref());
  else await startGameTransaction(db, ref());
});

/* ---------- card views ---------- */

/* A view is built once per key and then left alone, so snapshots never interrupt typing, taps or animations. */
let viewKey = "";

const resetView = () => {
  viewKey = "";
  cancelReveal();
  $("collect-list").replaceChildren();
};

const slideOut = (list: HTMLElement, old: HTMLElement) => {
  if (reducedMotion()) return;
  const ghost = old.cloneNode(true) as HTMLElement;
  ghost.className = "q-ghost";
  ghost.setAttribute("aria-hidden", "true");
  ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  ghost.inert = true;
  list.append(ghost);
  ghost.addEventListener("animationend", (e) => { if (e.target === ghost) ghost.remove(); });
};

const mountView = (key: string, build: () => HTMLElement): boolean => {
  const full = `${getLang()}|${key}`;
  if (viewKey === full) return false;
  viewKey = full;
  cancelReveal();
  const list = $("collect-list");
  const old = list.querySelector<HTMLElement>(".q-card");
  const wasTyping = list.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement;
  const next = build();
  next.classList.add("enter");
  list.replaceChildren(next);
  if (old) {
    slideOut(list, old);
    fx.swap();
  }
  /* keeps the phone keyboard open between consecutive clues */
  if (wasTyping) next.querySelector("input")?.focus({ preventScroll: true });
  return true;
};

const div = (cls: string, ...children: (Node | string)[]) => {
  const el = document.createElement("div");
  el.className = cls;
  el.append(...children);
  return el;
};

const para = (cls: string, text = "") => {
  const p = document.createElement("p");
  p.className = cls;
  p.textContent = text;
  return p;
};

const button = (cls: string, label: string, onTap: () => Promise<unknown>) => {
  const b = document.createElement("button");
  b.className = cls;
  b.textContent = label;
  b.addEventListener("click", () => act(b, onTap));
  return b;
};

const specLabels = (it: SetupItem) => {
  const l = document.createElement("span");
  l.textContent = langLabel(it.left, it.leftHe);
  const r = document.createElement("span");
  r.textContent = langLabel(it.right, it.rightHe);
  return div("spec-labels", l, r);
};

const marker = (cls: string, pos: number) => {
  const m = div("marker " + cls);
  setPos(m, pos);
  return m;
};

const dialWith = (...markers: HTMLElement[]) => {
  const bar = div("dial-bar", ...markers);
  return { bar, dial: div("dial", bar) };
};

const clueBox = (text: string) => div("clue-box", `“${text}”`);

const waitingDots = () => div("waiting-dots", document.createElement("span"), document.createElement("span"), document.createElement("span"));

/* ---------- reveal ---------- */

const SWEEP_MS = 1100;
let revealTimer = 0;
let revealPending = false;

const cancelReveal = () => {
  clearTimeout(revealTimer);
  revealPending = false;
};

const verdict = (pts: number): string =>
  [
    t("Way off…", "רחוק מאוד…"),
    t("In the area", "באזור"),
    t("Not bad!", "לא רע!"),
    t("So close!", "כמעט בול!"),
    t("Bullseye!", "בול!"),
  ][pts];

const showVerdict = (el: HTMLElement, pts: number) => {
  el.dataset.pts = String(pts);
  countUp(el, pts, (n) => `${verdict(pts)} ${t(`+${n} points`, `+${n} נקודות`)}`, 450);
};

/* scoring bands around the target; widths follow pointsFor */
const addZones = (bar: HTMLElement, target: number) => {
  bar.querySelector(".zones")?.remove();
  const band = div("zones-band", ...[60, 40, 24, 12].map((w) => {
    const z = document.createElement("i");
    z.style.width = `${w}%`;
    return z;
  }));
  band.style.left = `${target}%`;
  bar.prepend(div("zones", band));
};

/** Sweep the target in from the far side, then show how the guess scored. */
const playReveal = (bar: HTMLElement, targetEl: HTMLElement, target: number, guess: number, points: HTMLElement, details: HTMLElement[]) => {
  cancelReveal();
  const pts = pointsFor(target, guess);
  const sweep = reducedMotion() ? 0 : SWEEP_MS;
  const from = target > 50 ? 0 : 100;
  bar.querySelector(".zones")?.remove();
  points.textContent = "\u00a0";
  details.forEach((el) => el.classList.add("await"));
  revealPending = true;
  if (sweep) {
    targetEl.animate(
      [
        { left: `${from}%`, opacity: 0 },
        { left: `${from}%`, opacity: 1, offset: 0.12 },
        { left: `${target}%`, opacity: 1 },
      ],
      { duration: sweep, easing: "cubic-bezier(.3,.1,.15,1)" },
    );
    fx.sweep(sweep);
  }
  revealTimer = window.setTimeout(() => {
    revealPending = false;
    addZones(bar, target);
    replay(targetEl, "land");
    showVerdict(points, pts);
    replay(points, "pop");
    details.forEach((el) => el.classList.remove("await"));
    fx.result(pts);
    if (pts === 4) confetti(targetEl);
    render();
  }, sweep);
};

/* the score must not give the result away while the target is still moving */
const paintScore = (id: string) => {
  if (revealPending) return;
  const el = $(id);
  const text = chipScore(roomData!);
  if (el.textContent === text) return;
  el.textContent = text;
  replay(el, "bump");
};

/* ---------- collective (up front) ---------- */

function renderSkipDots(left: number) {
  const dots = $("skip-dots");
  dots.innerHTML = "";
  for (let i = 0; i < MAX_SKIPS; i++) {
    const d = document.createElement("span");
    d.className = "skip-dot" + (i < left ? "" : " used");
    dots.append(d);
  }
}

const mySet = (d: RoomData) => {
  const st = d.setup!;
  const entries = Object.entries(st.q);
  const mine = entries.filter(([, it]) => it.by === myPlayerId);
  const theirs = entries.filter(([, it]) => it.by !== myPlayerId);
  const partner = Object.values(d.players).find((p) => p.id !== myPlayerId);
  return { st, entries, mine, theirs, partner };
};

const chipScore = (d: RoomData): string => {
  const banked = d.score;
  if (d.setup && setupQList(d.setup.q).length > 0) {
    const pending = setupQList(d.setup.q).reduce(
      (s, it) => (it.answer != null ? s + pointsFor(it.target, it.answer) : s),
      0,
    );
    return pending > 0 ? `${banked} (+${pending})` : String(banked);
  }
  if (d.round && d.round.guess != null) {
    const p = pointsFor(d.round.target, d.round.guess);
    return p > 0 ? `${banked} (+${p})` : String(banked);
  }
  return String(banked);
};

const collectHeader = (d: RoomData, title: string, progress: string) => {
  show("collect");
  $("collect-code").textContent = d.code;
  $("collect-round").textContent = t(`Round ${d.group ?? 1}`, `סיבוב ${d.group ?? 1}`);
  $("collect-title").textContent = title;
  $("collect-progress").textContent = progress;
};

function renderCollect() {
  const d = roomData;
  if (!d?.setup || !myPlayerId) return;
  const { st, mine, partner } = mySet(d);
  const skips = st.byPlayer[myPlayerId]?.skips ?? MAX_SKIPS;
  const cur = mine.findIndex(([, it]) => it.clue.trim() === "");
  collectHeader(
    d,
    t("Your spectra — write a clue", "הספקטרומים שלך — כתבו רמז"),
    cur !== -1
      ? t(`Spectrum ${cur + 1} of ${mine.length} — write a clue`, `ספקטרום ${cur + 1} מתוך ${mine.length} — כתבו רמז`)
      : t("All your clues are in", "כל הרמזים שלך בפנים"),
  );
  $("skip-wrap").hidden = cur === -1;
  renderSkipDots(skips);
  if (cur !== -1) {
    const [key, it] = mine[cur];
    mountView(`clue:${st.startedAt}:${key}:${it.idx}`, () => clueCard(key, it, skips));
  } else {
    mountView(`clues-done:${st.startedAt}`, () => {
      const c = div("q-card", waitingDots());
      c.classList.add("waiting-card");
      return c;
    });
  }
  paintScore("collect-score");
  const allDone = allCluesDone(d);
  $("collect-done").hidden = cur !== -1 && !allDone;
  $("collect-done").textContent = allDone
    ? t("All clues are in — starting the guessing stage…", "כל הרמזים בפנים — מתחילים בשלב הניחושים…")
    : t(`Waiting for ${partner?.name ?? "the other player"} to finish their clues…`, `מחכים ש${partner?.name ?? "השחקן השני"} יסיים את הרמזים…`);
}

const clueCard = (key: string, it: SetupItem, skips: number): HTMLElement => {
  const badge = document.createElement("span");
  badge.className = "badge";
  badge.textContent = t(`Target: ${it.target}`, `מטרה: ${it.target}`);
  const hint = para("hint small-hint");
  hint.append(badge, t(" Give a clue that lands your partner near the target:", " תנו רמז שינחית את השותף ליד המטרה:"));
  const input = document.createElement("input");
  input.maxLength = 60;
  input.placeholder = t("e.g. “Sunday morning”", "למשל: “בוקר של יום ראשון”");
  input.autocomplete = "off";
  input.enterKeyHint = "send";
  input.value = draftClues[key] ?? "";
  const send = button("btn primary", t("Send clue", "שלחו רמז"), async () => {
    const v = input.value.trim();
    if (v) await updateDoc(ref(), { [`setup.q.${key}.clue`]: v });
  });
  /* a tap on Send must not take focus from the input, or the phone keyboard closes */
  send.addEventListener("mousedown", (e) => e.preventDefault());
  const syncSend = () => { send.disabled = !input.value.trim(); };
  input.addEventListener("input", () => {
    draftClues[key] = input.value;
    syncSend();
  });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) send.click(); });
  const skip = button("btn", t("Skip", "דלג"), async () => {
    if (await skipSetupTransaction(db, ref(), myPlayerId!, key)) delete draftClues[key];
  });
  skip.disabled = skips <= 0;
  syncSend();
  return div("q-card", specLabels(it), hint, dialWith(marker("target", it.target)).dial, input, div("card-actions", send, skip));
};

/** The result of the guess that was just locked; auto-advances, or on Continue. */
const showAnswer = (d: RoomData, key: string, it: SetupItem) => {
  collectHeader(d, t("How did you do?", "איך יצא לך?"), t("Next question in a moment…", "השאלה הבאה עוד רגע…"));
  $("collect-done").hidden = true;
  mountView(`answer:${d.setup!.startedAt}:${key}`, () => {
    const guess = it.answer ?? 50;
    const target = marker("target reveal", it.target);
    const { bar, dial } = dialWith(marker("arrow reveal", guess), target);
    const guesser = Object.keys(d.players).find((p) => p !== it.by)!;
    const who = guesser === myPlayerId ? t("You", "אתה") : d.players[guesser]?.name ?? t("They", "השני");
    const p = pointsFor(it.target, guess);
    const points = para("points");
    const detail = para("q-pts", t(`${who} guessed ${guess} — target was ${it.target} → +${p} pts`, `${who} ניחש ${guess} — המטרה הייתה ${it.target} → +${p} נקודות`));
    const go = button("btn timed", t("Continue", "המשך"), async () => {
      revealUntil = 0;
      render();
    });
    go.style.setProperty("--wait", `${Math.max(0, revealUntil - Date.now())}ms`);
    const actions = div("card-actions", go);
    playReveal(bar, target, it.target, guess, points, [detail, actions]);
    return div("q-card", specLabels(it), clueBox(it.clue), dial, points, detail, actions);
  });
};

function renderGuess() {
  const d = roomData;
  if (!d?.setup || !myPlayerId) return;
  $("skip-wrap").hidden = true;
  $("collect-done").hidden = true;
  const { st, entries, theirs } = mySet(d);
  const latest = latestAnswer(d);
  const next = entries.find(([, it]) => it.answer == null);
  if (latest && !revealElapsed()) {
    showAnswer(d, latest.key, latest.it);
  } else if (!next) {
    renderReveal();
    return;
  } else {
    const [key, it] = next;
    const guesser = Object.values(d.players).find((p) => p.id !== it.by)!;
    if (guesser.id === myPlayerId) {
      const cur = theirs.findIndex(([k]) => k === key);
      collectHeader(d, t("Your turn — guess the targets", "התור שלך — נחשו את המטרות"), t(`Guessing ${cur + 1} of ${theirs.length}`, `מנחש ${cur + 1} מתוך ${theirs.length}`));
      if (mountView(`guess:${st.startedAt}:${key}`, () => guessCard(key, it))) fx.turn();
    } else {
      collectHeader(d, t(`Waiting for ${guesser.name}…`, `מחכים ל${guesser.name}…`), "");
      mountView(`wait:${st.startedAt}:${key}`, () => {
        const title = para("hint", t(`${guesser.name} is answering…`, `${guesser.name} עונה…`));
        title.id = "waiting-title";
        const c = div("q-card", title, waitingDots(), specLabels(it), clueBox(it.clue), para("hint small-hint", t("Your turn comes right after.", "התור שלך מיד אחרי.")));
        c.classList.add("waiting-card");
        return c;
      });
    }
  }
  paintScore("collect-score");
}

const guessCard = (key: string, it: SetupItem): HTMLElement => {
  const arrow = marker("arrow", draftGuesses[key] ?? 50);
  const { bar, dial } = dialWith(arrow);
  dial.classList.add("guessing");
  const paint = () => {
    const v = draftGuesses[key] ?? 50;
    setPos(arrow, v);
    arrow.dataset.value = String(Math.round(v));
  };
  paint();
  bindDial(bar, () => true, (v) => { draftGuesses[key] = v; paint(); });
  const lock = button("btn primary", t("Lock guess", "נעילת ניחוש"), () =>
    updateDoc(ref(), { [`setup.q.${key}.answer`]: Math.round(draftGuesses[key] ?? 50), [`setup.q.${key}.answerAt`]: Date.now() }));
  return div("q-card", specLabels(it), clueBox(it.clue), para("hint small-hint", t("Drag the arrow to where the target is:", "גררו את החץ למקום שבו המטרה:")), dial, div("card-actions", lock));
};

/** One-screen recap of the whole round. */
function renderReveal() {
  const d = roomData;
  if (!d?.setup || !myPlayerId) return;
  const latest = latestAnswer(d);
  $("skip-wrap").hidden = true;
  if (latest && !revealElapsed()) {
    showAnswer(d, latest.key, latest.it);
    paintScore("collect-score");
    return;
  }
  const items = setupQList(d.setup.q);
  const total = items.reduce((s, it) => s + pointsFor(it.target, it.answer ?? 50), 0);
  collectHeader(d, t("Review — how close were you?", "סיכום — כמה קרובים הייתם?"), t(`${items.length} questions · +${total} points`, `${items.length} שאלות · +${total} נקודות`));
  $("collect-done").hidden = true;
  mountView(`recap:${d.setup.startedAt}`, () => {
    const rows = items.map((it, i) => {
      const guess = it.answer ?? 50;
      const p = pointsFor(it.target, guess);
      const { bar, dial } = dialWith(marker("arrow reveal", guess), marker("target reveal", it.target));
      addZones(bar, it.target);
      const pts = document.createElement("b");
      pts.className = "recap-pts";
      pts.dataset.pts = String(p);
      pts.textContent = `+${p}`;
      const clue = document.createElement("span");
      clue.textContent = `“${it.clue}”`;
      const row = div("recap-row", div("recap-head", clue, pts), specLabels(it), dial);
      row.style.setProperty("--i", String(i));
      return row;
    });
    const c = div("q-card", ...rows);
    c.classList.add("recap");
    if (d.host === myPlayerId) {
      const results = button("btn primary", t("See results", "הצגת תוצאות"), () => reviewSkipTransaction(db, ref(), myPlayerId!));
      results.id = "btn-results";
      c.append(div("card-actions", results));
    } else {
      c.append(para("hint small-hint", t("Waiting for the host to continue…", "מחכים שהמארח ימשיך…")));
    }
    return c;
  });
  /* the recap can show a moment before the room itself reaches the reveal phase */
  const results = document.getElementById("btn-results") as HTMLButtonElement | null;
  if (results) results.disabled = d.phase !== "reveal";
  paintScore("collect-score");
}

$("btn-leave-collect").addEventListener("click", confirmLeave);

function renderGame() {
  show("game");
  const r = roomData!.round;
  if (!r) return;
  const d = roomData!;
  const isGiver = r.giver === myPlayerId;
  const isGuesser = r.guesser === myPlayerId;
  const cluePhase = d.phase === "clue";
  const guessPhase = d.phase === "guess";
  const revealPhase = d.phase === "reveal";

  $("game-code").textContent = d.code;
  $("round-num").textContent = String(r.n);
  $("round-group").textContent = String(Math.max(1, Math.ceil(r.n / (d.questionsPerRound ?? DEFAULT_QUESTIONS_PER_ROUND))));
  $("round-info").textContent = t(`${d.players[r.giver].name} gives the clue${isGiver ? " — that's you" : ""}`, `${d.players[r.giver].name} נותן רמז${isGiver ? " — זה אתה" : ""}`);
  $("spec-left").textContent = langLabel(r.left, r.leftHe);
  $("spec-right").textContent = langLabel(r.right, r.rightHe);

  $("clue-box").hidden = !r.clue;
  $("clue-text").textContent = r.clue;

  const stage = `${r.n}:${d.phase}`;
  const newStage = stage !== shownRound;
  const newQuestion = shownRound.split(":")[0] !== String(r.n);
  shownRound = stage;
  if (newStage) {
    cancelReveal();
    $("dial-bar").querySelector(".zones")?.remove();
    if ((cluePhase && isGiver) || (guessPhase && isGuesser)) fx.turn();
  }
  if (newQuestion) replay($("game-question"), "enter");

  /* markers */
  $("target-marker").hidden = !isGiver || revealPhase;
  if (isGiver && !revealPhase) {
    setPos($("target-marker"), r.target);
    $("target-badge").textContent = t(`Target: ${r.target}`, `מטרה: ${r.target}`);
  }
  $("guess-arrow").hidden = !(isGuesser && guessPhase);
  if (isGuesser && guessPhase) {
    if (r.n !== resetRoundN) {
      draftGuess = 50;
      resetRoundN = r.n;
    }
    setPos($("guess-arrow"), draftGuess);
    $("guess-arrow").dataset.value = String(Math.round(draftGuess));
  }
  $("dial-bar").parentElement!.classList.toggle("guessing", isGuesser && guessPhase);
  $("reveal-guess").hidden = !revealPhase;
  $("reveal-target").hidden = !revealPhase;
  if (revealPhase && r.guess != null) {
    setPos($("reveal-guess"), r.guess);
    setPos($("reveal-target"), r.target);
    $("reveal-clue-line").hidden = !r.clue;
    $("reveal-clue").textContent = r.clue;
    $("reveal-delta").textContent = t(`Target ${r.target} vs guess ${r.guess} — off by ${Math.abs(r.target - r.guess)}`, `מטרה ${r.target} לעומת ניחוש ${r.guess} — במרחק ${Math.abs(r.target - r.guess)}`);
    if (newStage) playReveal($("dial-bar"), $("reveal-target"), r.target, r.guess, $("reveal-points"), [$("reveal-delta")]);
  }

  /* panels */
  $("giver-panel").hidden = !isGiver || revealPhase;
  if (isGiver && !revealPhase) {
    $("clue-input-wrap").hidden = !cluePhase;
    $("giver-wait").hidden = !guessPhase;
  }
  $("guess-panel").hidden = !isGuesser || revealPhase;
  if (isGuesser && !revealPhase) {
    $("guess-wait").hidden = !cluePhase;
    $("guess-dial").hidden = !guessPhase;
  }
  $("reveal-panel").hidden = !revealPhase;
  $("btn-next").textContent = (r.n % (d.questionsPerRound ?? DEFAULT_QUESTIONS_PER_ROUND) === 0) ? t("Finish round", "סיום סיבוב") : t("Next question", "שאלה הבאה");
  paintScore("score");
}

onTap("btn-continue", async () => {
  const d = roomData;
  if (!d) return;
  const n = d.round?.n ?? (d.collective ? 0 : null);
  if (n != null) await continueTransaction(db, ref(), n);
});

onTap("btn-send", async () => {
  const input = $("clue-input") as HTMLInputElement;
  const clue = input.value.trim();
  if (!clue) { input.focus(); return; }
  await updateDoc(ref(), { phase: "guess", "round.clue": clue });
  input.value = "";
});
$("clue-input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) $("btn-send").click(); });

onTap("btn-lock", () => updateDoc(ref(), { phase: "reveal", "round.guess": Math.round(draftGuess) }));

onTap("btn-next", async () => {
  const n = roomData?.round?.n;
  if (n) await nextRoundTransaction(db, ref(), n);
});

/* ---------- dial ---------- */

/** Drag or tap anywhere on the bar. A tap glides (CSS transition); a drag follows the finger exactly. */
function bindDial(bar: HTMLElement, enabled: () => boolean, onMove: (v: number) => void) {
  let pointer: number | null = null;
  let lastTick = 0;
  const move = (e: PointerEvent) => {
    const rect = bar.getBoundingClientRect();
    const v = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    onMove(v);
    const tick = Math.round(v / 5);
    if (tick !== lastTick) fx.tick();
    lastTick = tick;
  };
  bar.addEventListener("pointerdown", (e) => {
    if (pointer !== null || !enabled()) return;
    pointer = e.pointerId;
    bar.setPointerCapture(e.pointerId);
    move(e);
  });
  bar.addEventListener("pointermove", (e) => {
    if (e.pointerId !== pointer || !enabled()) return;
    bar.classList.add("dragging");
    move(e);
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    bar.classList.remove("dragging");
  };
  bar.addEventListener("pointerup", end);
  bar.addEventListener("pointercancel", end);
}

bindDial(
  $("dial-bar"),
  () => roomData?.phase === "guess" && roomData.round?.guesser === myPlayerId,
  (v) => {
    draftGuess = v;
    setPos($("guess-arrow"), v);
    $("guess-arrow").dataset.value = String(Math.round(v));
  },
);

/* moves the timed result on to the next question */
setInterval(() => {
  if (roomData?.collective && (roomData.phase === "guess" || roomData.phase === "reveal")) render();
}, 300);

show("home");
