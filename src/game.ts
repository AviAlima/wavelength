import { initializeApp } from "firebase/app";
import { getFirestore, initializeFirestore, doc, setDoc, updateDoc, deleteDoc, onSnapshot, serverTimestamp, deleteField } from "firebase/firestore";
import { firebaseConfig } from "./firebase-config.js";
import { pointsFor, startGameTransaction, nextRoundTransaction, continueTransaction, startCollectiveTransaction, skipSetupTransaction, setupDoneTransaction, guessTurnTransaction, reviewSkipTransaction, allCluesDone, setupQList, MAX_SKIPS, DEFAULT_QUESTIONS_PER_PLAYER, roundQuestionCount, type RoomData, type SetupItem } from "./game-logic.js";
import { CATEGORIES, SPECTRA_BY_CATEGORY, CATEGORY_HE } from "./spectra.js";
import { getLang, setLang, t, langLabel, applyStaticLang } from "./i18n.js";
import { fx, unlockAudio, isMuted, setMuted, reducedMotion, replay, countUp, confetti } from "./fx.js";
import { createDial, bindDial, swingNeedle, moveTarget, type Dial } from "./dial.js";
import { themeFor, homeTheme, setWaveSync, stirWaves, bigMoment, flash, intro, toast, clearOverlays, flyPoints, floatReaction } from "./stage.js";
import { watchKeyboard } from "./keyboard.js";
import { clueField, isTypingIn, typeIn } from "./clue-keyboard.js";
import { usesPartyFlow, partyQuestionCount, configurePartyTransaction, joinPlayerTransaction, startPartyTransaction, sendPartyClueTransaction, lockPartyGuessTransaction, advancePartyTransaction, type ScoringMode } from "./party-logic.js";

const VERSION = "2.3.0";
document.getElementById("version")!.textContent = VERSION;

document.getElementById("btn-update-version")!.addEventListener("click", () => {
  const url = new URL(window.location.href);
  url.searchParams.set("refresh", Date.now().toString());
  window.location.replace(url.toString());
});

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
  renderAvatarPicker();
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
let lobbyDeparture = "";
let seenAnswer: string | null = null;
let revealUntil = 0;
let shownRound = "";
let shownSummary = "";
let shownIntro: string | null = null;
let seenReaction: string | null = null;
let streak = 0;
let streakId = "";
let pendingSkip: { code: string; pid: string; key: string; startedAt: number; idx: number; button: HTMLButtonElement } | null = null;

const ref = () => doc(db, "rooms", roomCode!);
const screens: Record<string, HTMLElement> = { home: $("screen-home"), cats: $("screen-cats"), lobby: $("screen-lobby"), game: $("screen-game"), collect: $("screen-collect"), party: $("screen-party"), summary: $("screen-summary") };
const show = (name: string) => {
  if (!screens[name].hidden) return;
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
  resetView();
  if (name === "home" || name === "lobby") homeTheme();
  setWaveSync(name === "home" || name === "lobby" ? 0.35 : 0);
  window.scrollTo(0, 0);
};
const setTurnStatus = (id: string, tone: "action" | "waiting" | "success", text: string) => {
  const el = $(id);
  el.className = `turn-status ${tone}`;
  el.dataset.tone = tone;
  el.textContent = text;
};

/* ---------- home ---------- */

const AVATARS = [
  { icon: "🦊", en: "Fox", he: "שועל" },
  { icon: "🐱", en: "Cat", he: "חתול" },
  { icon: "👽", en: "Alien", he: "חייזר" },
  { icon: "🐼", en: "Panda", he: "פנדה" },
  { icon: "🦄", en: "Unicorn", he: "חד־קרן" },
  { icon: "🤖", en: "Robot", he: "רובוט" },
];
const safeAvatar = (icon?: string) => AVATARS.find((avatar) => avatar.icon === icon)?.icon ?? AVATARS[0].icon;
/* first visit: a random face, so friends rarely start out as twins */
let myAvatar = safeAvatar(localStorage.getItem("wave_avatar") ?? AVATARS[Math.floor(Math.random() * AVATARS.length)].icon);

function renderAvatarPicker() {
  const picker = $("avatar-picker");
  picker.replaceChildren();
  AVATARS.forEach((avatar) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "avatar-choice";
    button.textContent = avatar.icon;
    button.setAttribute("aria-label", t(avatar.en, avatar.he));
    button.setAttribute("aria-pressed", String(myAvatar === avatar.icon));
    button.addEventListener("click", () => {
      myAvatar = avatar.icon;
      localStorage.setItem("wave_avatar", myAvatar);
      picker.querySelectorAll("button").forEach((option) => {
        option.setAttribute("aria-pressed", String(option === button));
      });
    });
    picker.append(button);
  });
}
renderAvatarPicker();

/* the home dial is a toy: land on the bullseye and it moves somewhere else */
{
  let aim = 50;
  let target = 68;
  const hero = createDial({ needle: aim, target, shutter: "open" });
  $("home-dial").append(hero.el);
  bindDial(hero, {
    enabled: () => true,
    onTick: () => { fx.tick(); stirWaves(0.12); },
    onMove: (v) => { aim = v; hero.el.classList.add("touched"); hero.setNeedle(v); },
    onRelease: () => {
      const pts = pointsFor(target, aim);
      if (pts < 4) return;
      fx.result(pts);
      confetti(hero.el);
      setTimeout(() => {
        target = (target + 25 + Math.floor(Math.random() * 45)) % 90 + 5;
        moveTarget(hero, target);
      }, 700);
    },
  });
}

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
const CATEGORY_ICONS: Record<string, string> = {
  "Emotions": "💛",
  "Food & Drink": "🍕",
  "Nature & Weather": "🌤️",
  "Animals": "🦊",
  "People & Society": "🫂",
  "Technology": "🤖",
  "Arts & Entertainment": "🎬",
  "Lifestyle & Routine": "🛋️",
  "Abstract & Philosophy": "💭",
};

let catListBuilt = false;

function updateCatCount() {
  const selected = document.querySelectorAll<HTMLInputElement>("#cat-list input:checked").length;
  $("cat-count").textContent = selected
    ? t(`${selected} categories in the mix`, `${selected} קטגוריות במשחק`)
    : t("All categories, totally random", "כל הקטגוריות, בהפתעה מוחלטת");
}

function buildCatList() {
  const list = $("cat-list");
  const previous = new Set(Array.from(list.querySelectorAll<HTMLInputElement>("input:checked")).map((input) => input.value));
  const hadOptions = list.querySelector("input") !== null;
  list.innerHTML = "";
  CATEGORIES.forEach((c) => {
    const n = SPECTRA_BY_CATEGORY[c].length;
    const label = document.createElement("label");
    label.className = "cat-option";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = c;
    cb.checked = hadOptions ? previous.has(c) : true;
    cb.addEventListener("change", updateCatCount);
    const icon = document.createElement("span");
    icon.className = "cat-icon";
    icon.textContent = CATEGORY_ICONS[c] ?? "✨";
    const copy = document.createElement("span");
    copy.className = "cat-copy";
    const title = document.createElement("strong");
    title.textContent = catLabel(c);
    const count = document.createElement("small");
    count.textContent = t(`${n} spectra`, `${n} ספקטרומים`);
    copy.append(title, count);
    const check = document.createElement("span");
    check.className = "cat-check";
    check.textContent = "✓";
    label.append(cb, icon, copy, check);
    list.append(label);
  });
  updateCatCount();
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
$("btn-cat-all").addEventListener("click", () => {
  document.querySelectorAll<HTMLInputElement>("#cat-list input").forEach((input) => { input.checked = true; });
  updateCatCount();
});
$("btn-cat-surprise").addEventListener("click", () => {
  const picks = [...CATEGORIES].sort(() => Math.random() - .5).slice(0, 3);
  document.querySelectorAll<HTMLInputElement>("#cat-list input").forEach((input) => { input.checked = picks.includes(input.value); });
  updateCatCount();
});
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
      players: { [id]: { id, name: myName(), color: COLORS[0], avatar: myAvatar } },
      phase: "lobby",
      score: 0,
      questionsPerPlayer: DEFAULT_QUESTIONS_PER_PLAYER,
      collective: true,
      maxPlayers: 2,
      scoringMode: "cooperative",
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
    const id = freshId();
    const result = await joinPlayerTransaction(db, doc(db, "rooms", code), { id, name: myName(), color: COLORS[Math.floor(Math.random() * COLORS.length)], avatar: myAvatar }, myPlayerId);
    if ("error" in result) {
      alert(result.error === "missing" ? t("Room not found", "החדר לא נמצא") : result.error === "full" ? t("Room is full", "החדר מלא") : t("The game already started", "המשחק כבר התחיל"));
      return;
    }
    sessionStorage.setItem("wave_player_id", result.id);
    myPlayerId = result.id;
    openRoom(code);
  } catch (err) { alert(t("Could not join: ", "לא הצלחנו להצטרף: ") + (err as Error).message); }
}

function openRoom(code: string) {
  roomCode = code;
  lobbyDeparture = "";
  if (unsub) unsub();
  unsub = onSnapshot(doc(db, "rooms", code), { includeMetadataChanges: true }, (snap) => {
    if (roomCode !== code) return;
    if (!snap.exists()) {
      void leaveRoom(true);
      alert(t("Another player left and the party closed.", "משתתף אחר עזב והמשחק נסגר."));
      return;
    }
    const incoming = snap.data() as RoomData;
    if (roomData?.phase === "lobby" && roomData.code === code) {
      const departed = Object.values(roomData.players).filter((player) => !incoming.players[player.id]);
      if (departed.length) lobbyDeparture = departed.map((player) => player.name).join(", ");
    }
    roomData = incoming;
    setSync(!!(snap.metadata.hasPendingWrites || snap.metadata.fromCache));
    if (roomData && roomData.setup && roomData.setup.startedAt !== lastSetupStart) {
      lastSetupStart = roomData.setup.startedAt;
      setupDoneFired = false;
      guessTurnFired = false;
      lastTurn = "";
      draftClues = {};
      draftGuesses = {};
    }
    trackAnswer(roomData);
    trackReaction(roomData);
    trackIntro(roomData);
    render();
  });
}

const setSync = (warn: boolean) => {
  $("sync-dot").classList.toggle("warn", warn);
};

async function leaveRoom(remoteClosed = false) {
  const departingCode = roomCode;
  const departingData = roomData;
  const departingId = myPlayerId;
  // Detach before our own write can notify this client of the deleted room.
  if (unsub) unsub();
  unsub = null;
  sessionStorage.removeItem("wave_player_id");
  myPlayerId = null;
  roomCode = null;
  roomData = null;
  pendingSkip = null;
  unsaved = {};
  settingsSave = null;
  $("skip-confirm").hidden = true;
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
  shownIntro = null;
  seenReaction = null;
  streak = 0;
  streakId = "";
  clearOverlays();
  show("home");
  if (!remoteClosed && departingCode && departingData && departingId) {
    try {
      const departingRef = doc(db, "rooms", departingCode);
      if (departingData.phase === "lobby" && departingData.host !== departingId) {
        await updateDoc(departingRef, { [`players.${departingId}`]: deleteField() });
      } else {
        await deleteDoc(departingRef);
      }
    } catch (e) { /* Room may already have been closed by another player. */ }
  }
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
$("btn-leave-party").addEventListener("click", confirmLeave);
$("btn-end").addEventListener("click", confirmLeave);
$("btn-stay").addEventListener("click", () => { $("leave-confirm").hidden = true; });
$("btn-confirm-leave").addEventListener("click", () => {
  $("leave-confirm").hidden = true;
  leaveRoom();
});

function cancelSkip() {
  const button = pendingSkip?.button;
  pendingSkip = null;
  $("skip-confirm").hidden = true;
  if (button?.isConnected) button.focus();
}
$("btn-cancel-skip").addEventListener("click", cancelSkip);
$("skip-confirm").addEventListener("keydown", (event) => {
  if (event.key === "Escape") cancelSkip();
  if (event.key === "Tab") {
    event.preventDefault();
    (document.activeElement === $("btn-cancel-skip") ? $("btn-confirm-skip") : $("btn-cancel-skip")).focus();
  }
});
$("btn-confirm-skip").addEventListener("click", async () => {
  const request = pendingSkip;
  pendingSkip = null;
  $("skip-confirm").hidden = true;
  if (!request || roomCode !== request.code || myPlayerId !== request.pid) return;
  const oldDraft = draftClues[request.key];
  delete draftClues[request.key];
  try {
    await skipSetupTransaction(db, doc(db, "rooms", request.code), request.pid, request.key, request);
  } catch (err) {
    if (oldDraft !== undefined) draftClues[request.key] = oldDraft;
    alert(t("Failed: ", "שגיאה: ") + (err as Error).message);
    render();
  }
});

/* Room settings show at once and are saved behind the scenes; a failed save puts the old choice back. */
type RoomSettings = Parameters<typeof configurePartyTransaction>[3];
let unsaved: RoomSettings = {};
let settingsSave: Promise<boolean> | null = null;

const saveSettings = (changes: RoomSettings): void => {
  if (!myPlayerId || roomData?.phase !== "lobby") return;
  Object.assign(unsaved, changes, changes.maxPlayers === 2 ? { scoringMode: "cooperative" } : {});
  settingsSave ??= flushSettings(ref(), myPlayerId, unsaved);
  render();
};

/** One save at a time: taps made during a save go out together in the next one. */
async function flushSettings(room: ReturnType<typeof ref>, pid: string, pending: RoomSettings): Promise<boolean> {
  /* after leaving, `unsaved` belongs to another room */
  const current = () => unsaved === pending;
  let ok = true;
  try {
    while (ok && current() && Object.keys(pending).length) {
      const batch = { ...pending };
      ok = await configurePartyTransaction(db, room, pid, batch);
      if (!ok || !current()) break;
      if (roomData) roomData = { ...roomData, ...batch };
      for (const key of Object.keys(batch) as (keyof RoomSettings)[]) if (pending[key] === batch[key]) delete pending[key];
    }
    if (!ok && current()) alert(t("Room settings have changed. Please try again.", "הגדרות החדר השתנו, נסו שוב."));
  } catch (err) {
    ok = false;
    if (current()) alert(t("Failed: ", "שגיאה: ") + (err as Error).message);
  }
  if (current()) {
    unsaved = {};
    settingsSave = null;
    if (roomData?.phase === "lobby") render();
  }
  return ok;
}

document.querySelectorAll<HTMLButtonElement>(".qpr-option").forEach((button) =>
  button.addEventListener("click", () => saveSettings({ questionsPerPlayer: Number(button.dataset.value) })));
document.querySelectorAll<HTMLButtonElement>("[data-capacity]").forEach((button) =>
  button.addEventListener("click", () => saveSettings({ maxPlayers: Number(button.dataset.capacity) })));
document.querySelectorAll<HTMLButtonElement>("[data-scoring]").forEach((button) =>
  button.addEventListener("click", () => saveSettings({ scoringMode: button.dataset.scoring as ScoringMode })));

($("collective-toggle") as HTMLInputElement).addEventListener("change", async () => {
  if (!roomCode) return;
  const v = ($("collective-toggle") as HTMLInputElement).checked;
  try { await updateDoc(ref(), { collective: v }); } catch (e) { alert(t("Failed: ", "שגיאה: ") + (e as Error).message); }
});

/* ---------- render ---------- */

function render() {
  if (!roomData) return;
  if (roomData.party) {
    if (roomData.phase === "summary") renderSummary();
    else renderParty();
    return;
  }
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

/* ---------- reactions and round intro ---------- */

const REACTIONS = ["😂", "🔥", "🤯", "👏", "🙈"];
let lastSent = 0;

const sendReaction = (emoji: string) => {
  if (!roomData || !myPlayerId || !REACTIONS.includes(emoji) || Date.now() - lastSent < 500) return;
  lastSent = Date.now();
  const id = uid();
  seenReaction = id;
  fx.react();
  floatReaction(emoji, safeAvatar(roomData.players[myPlayerId]?.avatar));
  /* a lost reaction is not worth an error message */
  updateDoc(ref(), { react: { id, by: myPlayerId, emoji } }).catch(() => {});
};

document.querySelectorAll<HTMLElement>(".reactions").forEach((bar) => REACTIONS.forEach((emoji) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "react-btn";
  b.textContent = emoji;
  b.addEventListener("click", () => sendReaction(emoji));
  bar.append(b);
}));

const trackReaction = (d: RoomData) => {
  const id = d.react?.id ?? "";
  const first = seenReaction === null;
  if (id === seenReaction) return;
  /* our own reaction already floated; an older one may still echo back before the write lands */
  const mine = d.react?.by === myPlayerId;
  seenReaction = id;
  if (first || !id || mine || !REACTIONS.includes(d.react!.emoji)) return;
  fx.react();
  floatReaction(d.react!.emoji, safeAvatar(d.players[d.react!.by]?.avatar));
};

const roundNumber = (d: RoomData): number =>
  d.party ? Math.ceil(d.party.n / partyQuestionCount(d))
    : d.collective ? d.group ?? 1
      : Math.max(1, Math.ceil((d.round?.n ?? 1) / roundQuestionCount(d)));

/** Players fly in when a round starts, but not when someone reloads in the middle of one. */
const trackIntro = (d: RoomData) => {
  const id = d.phase === "lobby" || d.phase === "summary" ? "between" : `round:${roundNumber(d)}`;
  const starting = shownIntro === "between" && id !== "between";
  shownIntro = id;
  if (!starting) return;
  streak = 0;
  intro(Object.values(d.players).map((p) => safeAvatar(p.avatar)), t(`Round ${roundNumber(d)}`, `סיבוב ${roundNumber(d)}`));
  setTimeout(fx.slam, 380);
};

/** Everyone's faces in the header; whoever we are waiting for stands out. */
const renderCast = (id: string, d: RoomData, active: string[]) => {
  const box = $(id);
  const key = JSON.stringify([Object.values(d.players).map((p) => [p.id, p.avatar]), active]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren(...Object.values(d.players).map((p) => {
    const face = document.createElement("span");
    face.className = `cast-face${active.includes(p.id) ? " active" : ""}`;
    face.textContent = safeAvatar(p.avatar);
    face.title = p.name;
    return face;
  }));
};

const REVEAL_MS = 5500;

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
  const room: RoomData = { ...roomData!, ...unsaved };
  $("party-settings").setAttribute("aria-busy", String(settingsSave !== null));
  $("lobby-departure").hidden = !lobbyDeparture;
  $("lobby-departure").textContent = lobbyDeparture ? t(`${lobbyDeparture} left the party.`, `${lobbyDeparture} עזב את המשחק.`) : "";
  $("lobby-code").textContent = room.code;
  const list = $("lobby-players");
  const players = Object.values(room.players);
  const capacity = room.maxPlayers ?? 2;
  const signature = JSON.stringify([getLang(), myPlayerId, players, capacity]);
  if (list.dataset.players !== signature) {
    const previousIds = new Set(Array.from(list.querySelectorAll<HTMLElement>("[data-player]")).map((row) => row.dataset.player));
    if (previousIds.size && players.some((p) => !previousIds.has(p.id))) fx.join();
    list.replaceChildren();
    players.forEach((p) => {
      const row = document.createElement("div");
      row.className = "player-row";
      row.dataset.player = p.id;
      if (!previousIds.has(p.id)) row.classList.add("player-arrived");
      const avatar = document.createElement("span");
      avatar.className = "player-avatar";
      avatar.textContent = safeAvatar(p.avatar);
      avatar.setAttribute("aria-hidden", "true");
      const name = document.createElement("span");
      name.className = "player-name";
      name.textContent = `${p.name}${p.id === myPlayerId ? t(" (you)", " (אתה)") : ""}`;
      row.append(avatar, name);
      list.append(row);
    });
    if (players.length < capacity) {
      const empty = document.createElement("div");
      empty.className = "player-seat-empty";
      const icon = document.createElement("span");
      icon.className = "player-avatar";
      icon.textContent = "✦";
      icon.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.textContent = t("Your friend goes here", "המקום של החבר שלכם");
      empty.append(icon, label);
      list.append(empty);
    }
    list.dataset.players = signature;
  }
  const n = Object.values(room.players).length;
  const isHost = room.host === myPlayerId;
  const partyFlow = usesPartyFlow(room);
  const competitive = room.scoringMode === "competitive";
  const minimumPlayers = competitive ? 3 : 2;
  $("party-settings").hidden = !isHost;
  document.querySelectorAll<HTMLButtonElement>("[data-capacity]").forEach((button) => {
    button.setAttribute("aria-pressed", String(Number(button.dataset.capacity) === capacity));
    button.disabled = Number(button.dataset.capacity) < n;
  });
  document.querySelectorAll<HTMLButtonElement>("[data-scoring]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.scoring === (room.scoringMode ?? "cooperative")));
    button.disabled = button.dataset.scoring === "competitive" && capacity < 3;
  });
  $("competitive-note").hidden = capacity >= 3;
  $("party-mode-note").textContent = partyFlow
    ? t(`${n}/${capacity} players · ${competitive ? "Competitive" : "Together"}`, `${n}/${capacity} שחקנים · ${competitive ? "תחרותי" : "שיתופי"}`)
    : t("Together · shared team score", "ביחד · ניקוד קבוצתי משותף");
  $("party-scoring-help").textContent = competitive
    ? t("Guessers earn 0–4 points. The clue giver earns their average. Everyone gives the same number of clues. Ties share a rank.", "כל מנחש מקבל 0–4 נקודות. נותן הרמז מקבל את הממוצע שלהם. כולם נותנים אותו מספר רמזים. בתיקו חולקים מקום.")
    : partyFlow ? t("The team earns the average of the guessers' points, up to 4 per question. Everyone gives the same number of clues.", "הקבוצה מקבלת את ממוצע נקודות המנחשים, עד 4 לשאלה. כולם נותנים אותו מספר רמזים.") : t("Every successful guess adds to your shared score.", "כל ניחוש מוצלח מצטרף לניקוד המשותף.");
  const start = $("btn-start") as HTMLButtonElement;
  start.hidden = !isHost;
  start.disabled = n < minimumPlayers;
  start.textContent = n < minimumPlayers ? t(`Waiting for ${minimumPlayers - n} more…`, `מחכים לעוד ${minimumPlayers - n}…`) : t("Start game", "התחל משחק");
  $("lobby-waiting").hidden = n >= minimumPlayers;
  $("lobby-note").hidden = isHost || n < minimumPlayers;
  const qpr = room.questionsPerPlayer ?? DEFAULT_QUESTIONS_PER_PLAYER;
  const previewPlayers = Math.max(minimumPlayers, n);
  $("qpr-total").textContent = t(`${qpr} clues each · ${qpr * previewPlayers} questions for ${previewPlayers} players`, `${qpr} רמזים לכל שחקן · ${qpr * previewPlayers} שאלות ל־${previewPlayers} שחקנים`);
  if (isHost) {
    $("qpr-wrap").hidden = false;
    $("lobby-qpr").hidden = true;
    ($("qpr-input") as HTMLInputElement).value = String(qpr);
    document.querySelectorAll<HTMLButtonElement>(".qpr-option").forEach((option) => {
      const selected = Number(option.dataset.value) === qpr;
      option.classList.toggle("selected", selected);
      option.setAttribute("aria-pressed", String(selected));
    });
  } else {
    $("qpr-wrap").hidden = true;
    $("lobby-qpr").hidden = false;
    $("lobby-qpr").textContent = t(`Clues per player: ${qpr}`, `רמזים לכל שחקן: ${qpr}`);
  }
  const cats = room.categories?.length ? room.categories : null;
  $("lobby-cats").textContent = cats
    ? t(`${cats.length} categories selected`, `${cats.length} קטגוריות נבחרו`)
    : t("All categories — surprise me", "כל הקטגוריות — בהפתעה");
  const collective = room.collective ?? true;
  if (isHost) {
    const toggle = $("collective-toggle") as HTMLInputElement;
    if (document.activeElement !== toggle) toggle.checked = collective;
    $("collective-wrap").hidden = partyFlow;
    $("lobby-collective").hidden = true;
  } else {
    $("collective-wrap").hidden = true;
    $("lobby-collective").hidden = partyFlow;
    $("lobby-collective").textContent = collective
      ? t("Party mode: clues first, guesses second", "מצב מסיבה: קודם רמזים, אחר כך ניחושים")
      : t("Classic mode: one question at a time", "מצב קלאסי: שאלה אחת בכל פעם");
  }
}

const syncTitle = (pct: number): string =>
  pct >= 90 ? t("Mind readers 🔮", "קוראי מחשבות 🔮")
    : pct >= 70 ? t("On the same wavelength 🌊", "על אותו גל 🌊")
      : pct >= 45 ? t("Getting in tune 🎧", "מתחילים להתכוונן 🎧")
        : pct >= 20 ? t("Bad reception 📻", "קליטה חלשה 📻")
          : t("Different planets 🪐", "כל אחד בכוכב אחר 🪐");

let summaryShown = "";

/** The dial as a sync meter: how much of the round's possible score was made. */
const renderSyncMeter = (key: string, pct: number) => {
  const id = `${getLang()}|${key}`;
  if (summaryShown === id) return;
  summaryShown = id;
  const dial = createDial({ needle: 0, icon: "🌊", shutter: "closed" });
  dial.el.classList.add("meter");
  const label = para("meter-pct", "0%");
  const title = para("meter-title", syncTitle(pct));
  $("summary-meter").replaceChildren(dial.el, label, title);
  setTimeout(() => { dial.setNeedle(pct); setWaveSync(pct / 100); }, 350);
  countUp(label, pct, (n) => `${n}%`, 1700);
};

const renderPodium = (d: RoomData) => {
  const key = `podium:${d.party!.n}:${getLang()}`;
  if (summaryShown === key) return;
  summaryShown = key;
  const ordered = [...d.party!.order].sort((a, b) => d.party!.scores[b] - d.party!.scores[a]).slice(0, 3);
  const top = Math.max(1, d.party!.scores[ordered[0]]);
  $("summary-meter").replaceChildren(div("podium", ...ordered.map((id, i) => {
    const step = div("podium-step", formatPoints(d.party!.scores[id]));
    step.style.setProperty("--h", `${50 + 90 * (d.party!.scores[id] / top)}px`);
    const col = div(`podium-col place-${i + 1}`, div("podium-face", safeAvatar(d.players[id].avatar)), div("podium-name", d.players[id].name), step);
    col.style.setProperty("--i", String(ordered.length - i));
    return col;
  })));
  setWaveSync(1);
};

function renderSummary() {
  show("summary");
  const d = roomData!;
  if (d.party) {
    $("summary-title").textContent = t(`Round ${Math.ceil(d.party.n / partyQuestionCount(d))} complete!`, `סיבוב ${Math.ceil(d.party.n / partyQuestionCount(d))} הסתיים!`);
    $("summary-round").textContent = t(`${d.questionsPerPlayer ?? 1} clues each · ${partyQuestionCount(d)} questions completed`, `${d.questionsPerPlayer ?? 1} רמזים לכל שחקן · ${partyQuestionCount(d)} שאלות הושלמו`);
    $("summary-total").textContent = d.scoringMode === "competitive" ? t("The standings 🏆", "טבלת הניקוד 🏆") : t(`Team score: ${formatPoints(d.score)}`, `ניקוד קבוצתי: ${formatPoints(d.score)}`);
    renderPartyStandings($("summary-standings"), d);
    /* the podium already shows everyone in a three-player game */
    $("summary-standings").hidden = d.party.order.length <= 3;
    $("btn-continue").hidden = d.host !== myPlayerId;
    $("summary-wait").hidden = d.host === myPlayerId;
    $("summary-hero").hidden = true;
    const share = (d.roundScore ?? 0) / (partyQuestionCount(d) * 4);
    if (d.scoringMode === "competitive") renderPodium(d);
    else renderSyncMeter(`party:${d.party.n}`, Math.round(share * 100));
    celebrate(`party:${d.party.n}`, $("summary-title"), d.scoringMode === "competitive" || share >= 0.5);
    return;
  }
  $("summary-standings").replaceChildren();
  const qpr = roundQuestionCount(d);
  const n = d.collective ? (d.setup ? Object.values(d.setup.q).length : 0) : (d.round?.n ?? 0);
  const group = d.collective ? (d.group ?? 1) : Math.max(1, Math.ceil(n / qpr));
  $("summary-title").textContent = t(`Round ${group} complete!`, `סיבוב ${group} הסתיים!`);
  $("summary-round").textContent = t(`${n} questions played, +${d.roundScore ?? 0} points this round`, `${n} שאלות הושלמו, +${d.roundScore ?? 0} נקודות בסיבוב הזה`);
  $("summary-total").textContent = t(`Total score: ${d.score}`, `ניקוד כולל: ${d.score}`);
  const isHost = d.host === myPlayerId;
  $("btn-continue").hidden = !isHost;
  $("summary-wait").hidden = isHost;
  const won = d.roundScore ?? 0;
  $("summary-hero").hidden = false;
  renderSyncMeter(`${group}:${n}`, Math.round((won / Math.max(1, (d.collective ? n : qpr) * 4)) * 100));
  if (celebrate(`${group}:${n}`, $("summary-hero"), won / Math.max(1, d.collective ? n : qpr) >= 2)) {
    countUp($("summary-hero"), won, (v) => `+${v}`, 1000);
  }
}

/** Once per finished round, however many times the summary re-renders. */
const celebrate = (key: string, el: HTMLElement, big: boolean): boolean => {
  if (key === shownSummary) return false;
  shownSummary = key;
  replay(el, "pop");
  fx.fanfare();
  if (big) setTimeout(() => confetti(el, 90), 1300);
  return true;
};

/* ---------- game ---------- */

onTap("btn-start", async () => {
  if (settingsSave && !(await settingsSave)) return;
  if (!roomData) return;
  if (roomData.questionsPerPlayer === undefined) {
    const saved = await configurePartyTransaction(db, ref(), myPlayerId!, { questionsPerPlayer: DEFAULT_QUESTIONS_PER_PLAYER });
    if (!saved) return;
  }
  if (usesPartyFlow(roomData)) await startPartyTransaction(db, ref(), myPlayerId!);
  else if (roomData.collective) await startCollectiveTransaction(db, ref());
  else await startGameTransaction(db, ref());
});

/* ---------- card views ---------- */

/* A view is built once per key and then left alone, so snapshots never interrupt typing, taps or animations. */
let viewKey = "";
let shownDial = "";

const resetView = () => {
  viewKey = "";
  shownDial = "";
  summaryShown = "";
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

/** `still` swaps the card in place, for a result that continues from the dial already on screen. */
const mountView = (key: string, build: () => HTMLElement, still = false): boolean => {
  const full = `${getLang()}|${key}`;
  if (viewKey === full) return false;
  viewKey = full;
  cancelReveal();
  const list = $("collect-list");
  const old = list.querySelector<HTMLElement>(".q-card");
  const wasTyping = list.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement;
  const ownKeyboard = isTypingIn(list);
  const next = build();
  if (!still) next.classList.add("enter");
  list.replaceChildren(next);
  if (old && !still) {
    slideOut(list, old);
    fx.swap();
  }
  /* keeps the phone keyboard open between consecutive clues */
  if (wasTyping) next.querySelector("input")?.focus({ preventScroll: true });
  if (ownKeyboard) typeIn(next);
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

const specLabels = (it: Pick<SetupItem, "left" | "right" | "leftHe" | "rightHe">) => {
  const l = document.createElement("span");
  l.dir = "auto";
  l.textContent = langLabel(it.left, it.leftHe);
  const r = document.createElement("span");
  r.dir = "auto";
  r.textContent = langLabel(it.right, it.rightHe);
  return div("spec-labels", l, r);
};

const clueBox = (text: string, avatar?: string) => {
  const box = div("clue-box", `“${text}”`);
  if (avatar) box.prepend(div("clue-from", safeAvatar(avatar)));
  return box;
};

const dialLabel = () => t("Your guess", "הניחוש שלך");
const myIcon = () => safeAvatar(roomData?.players[myPlayerId ?? ""]?.avatar);
/** The clue giver's dial while others guess: a glance at the giver's screen must not give the target away. */
const spyDial = (target: number): Dial => createDial({ target, shutter: "spy", spyLabel: t("Hold to peek at the target", "החזיקו כדי להציץ במטרה") });
const spyHint = () => para("hint small-hint spy-hint", t("👀 Target hidden. Hold and slide on the dial to peek", "👀 המטרה מוסתרת. החזיקו והחליקו על החוגה להצצה"));

const tickDial = () => { fx.tick(); stirWaves(0.12); };

const waitingDots = () => div("waiting-dots", document.createElement("span"), document.createElement("span"), document.createElement("span"));

/* ---------- reveal ---------- */

const DRUM_MS = 800;
const OPEN_MS = 750;
const FLY_MS = 600;
let revealTimers: number[] = [];
let revealPending = false;

const cancelReveal = () => {
  revealTimers.forEach(clearTimeout);
  revealTimers = [];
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

const countStreak = (id: string, pts: number) => {
  if (id === streakId) return;
  streakId = id;
  streak = pts >= 3 ? streak + 1 : 0;
  if (streak >= 2) toast(t(`🔥 ${streak} in a row!`, `🔥 ${streak} ברצף!`));
};

interface Reveal {
  /** Names the question, so a redraw does not count it twice. */
  id: string;
  dial: Dial;
  guess: number;
  pts: number;
  score: HTMLElement;
  headline?: HTMLElement;
  /** Fade in together with the verdict. */
  details: HTMLElement[];
  /** This player already knows the target, so the suspense is in where the needle stops. */
  knowsTarget?: boolean;
}

/** Drum roll, the shutter turns away (or the needle settles), then the verdict. */
const playReveal = (r: Reveal) => {
  cancelReveal();
  const { dial, pts } = r;
  const calm = reducedMotion();
  if (r.headline) r.headline.textContent = "\u00a0";
  r.details.forEach((el) => el.classList.add("await"));
  revealPending = true;
  const after = (ms: number, fn: () => void) => revealTimers.push(window.setTimeout(fn, calm ? 0 : ms));

  dial.el.classList.add("tension");
  if (!calm) {
    fx.drum(DRUM_MS);
    stirWaves(1);
    if (r.knowsTarget) swingNeedle(dial, r.guess, DRUM_MS + OPEN_MS);
  }
  after(DRUM_MS, () => {
    dial.el.classList.add("opened");
    if (!calm) fx.open(OPEN_MS);
  });
  after(DRUM_MS + OPEN_MS, () => {
    dial.el.classList.remove("tension");
    dial.el.classList.add("landed");
    dial.target?.querySelector(`[data-band="${pts}"]`)?.classList.add("hit");
    if (r.headline) {
      showVerdict(r.headline, pts);
      replay(r.headline, "stamp");
    }
    r.details.forEach((el) => el.classList.remove("await"));
    fx.result(pts);
    setWaveSync(pts / 4);
    stirWaves(pts / 4);
    if (pts > 0) flyPoints(dial.el, r.score, `+${pts}`);
    if (pts === 4) {
      flash();
      bigMoment(t("Bullseye!", "בול!"));
      confetti(dial.el, 110);
    } else if (pts === 3) confetti(dial.el, 36);
    countStreak(r.id, pts);
  });
  after(DRUM_MS + OPEN_MS + FLY_MS, () => {
    revealPending = false;
    render();
  });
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

/* ---------- party (3+ players) ---------- */

const formatPoints = (value: number): string => new Intl.NumberFormat(getLang() === "he" ? "he-IL" : "en-US", { maximumFractionDigits: 1 }).format(value);

function renderPartyStandings(list: HTMLElement, d: RoomData) {
  list.replaceChildren();
  if (d.scoringMode !== "competitive" || !d.party) return;
  const ordered = [...d.party.order].sort((a, b) => d.party!.scores[b] - d.party!.scores[a]);
  ordered.forEach((id) => {
    const row = document.createElement("div");
    row.className = "party-standing";
    const rank = ordered.findIndex((other) => Math.abs(d.party!.scores[other] - d.party!.scores[id]) < 1e-9) + 1;
    const name = document.createElement("span");
    name.textContent = `${rank === 1 ? "🏆" : rank} ${safeAvatar(d.players[id].avatar)} ${d.players[id].name}`;
    const points = document.createElement("b");
    points.textContent = formatPoints(d.party!.scores[id]);
    row.dataset.player = id;
    row.append(name, points);
    list.append(row);
  });
}

async function runPartyAction(button: HTMLButtonElement, action: () => Promise<boolean>) {
  button.classList.add("busy");
  button.dataset.busy = "true";
  button.disabled = true;
  try {
    const ok = await action();
    if (!ok) alert(t("The turn has changed. Please try again.", "התור השתנה, נסו שוב."));
  } catch (err) { alert(t("Failed: ", "שגיאה: ") + (err as Error).message); }
  finally {
    button.classList.remove("busy");
    delete button.dataset.busy;
    if (roomData?.party && roomData.phase !== "summary") renderParty();
  }
}

function renderParty() {
  const d = roomData!;
  const party = d.party!;
  const r = party.round;
  const me = myPlayerId!;
  const giver = me === r.giver;
  const locked = r.guesses[me] !== undefined;
  const competitive = d.scoringMode === "competitive";
  const guessers = party.order.filter((id) => id !== r.giver);
  show("party");
  $("party-code").textContent = `#${d.code}`;
  $("party-progress").textContent = t(
    `Round ${Math.ceil(party.n / partyQuestionCount(d))} · clue ${(party.n - 1) % partyQuestionCount(d) + 1} of ${partyQuestionCount(d)} · ${d.players[r.giver].name} gives the clue`,
    `סיבוב ${Math.ceil(party.n / partyQuestionCount(d))} · רמז ${(party.n - 1) % partyQuestionCount(d) + 1} מתוך ${partyQuestionCount(d)} · ${d.players[r.giver].name} נותן רמז`,
  );
  setTurnStatus("party-status", d.phase === "reveal" ? "success" : ((d.phase === "clue" && giver) || (d.phase === "guess" && !giver && !locked)) ? "action" : "waiting",
    d.phase === "reveal" ? t("Everyone locked — the reveal!", "כולם נעלו — חושפים!")
      : d.phase === "clue" ? giver ? t("Your turn — write a clue", "התור שלך — כתבו רמז") : t(`Waiting for ${d.players[r.giver].name}'s clue…`, `מחכים לרמז של ${d.players[r.giver].name}…`)
        : giver || locked ? t("Waiting for the other guesses…", "מחכים לשאר הניחושים…") : t("Aim the needle and lock it", "כוונו את המחט ונעלו"));

  const ready = $("party-ready");
  ready.replaceChildren();
  ready.hidden = d.phase !== "guess";
  if (d.phase === "guess") {
    guessers.forEach((id) => {
      const chip = document.createElement("span");
      chip.className = "ready-chip";
      chip.dataset.locked = String(r.guesses[id] !== undefined);
      chip.textContent = `${safeAvatar(d.players[id].avatar)} ${d.players[id].name} ${r.guesses[id] !== undefined ? "✓" : "…"}`;
      ready.append(chip);
    });
  }
  const content = $("party-content");
  const key = `${d.code}:${party.n}:${d.phase}:${getLang()}:${me}`;
  // Remote locks update readiness without replacing the active clue/range input.
  if (content.dataset.key !== key) {
    content.dataset.key = key;
    cancelReveal();
    themeFor(r.left + r.right);
    if (d.phase !== "reveal") setWaveSync(0);
    const c = div("q-card enter");
    if (r.clue) c.append(clueBox(r.clue, d.players[r.giver].avatar));
    if ((d.phase === "clue" && giver) || (d.phase === "guess" && !giver && !locked)) fx.turn();
    else if (d.phase !== "reveal") fx.swap();
    if (d.phase === "clue" && giver) {
      const hint = para("hint small-hint", t("Only you can see the target. Give a clue that points there:", "רק אתם רואים את המטרה. תנו רמז שמכוון אליה:"));
      const badge = para("badge", t(`Target: ${r.target}`, `מטרה: ${r.target}`));
      const form = document.createElement("form");
      const input = document.createElement("input");
      input.id = "party-clue";
      input.maxLength = 60;
      input.enterKeyHint = "send";
      input.placeholder = t("A clue for everyone…", "רמז לכולם…");
      input.setAttribute("aria-label", t("Your clue", "הרמז שלך"));
      const send = document.createElement("button");
      send.id = "party-send";
      send.className = "btn primary";
      send.textContent = t("Send clue", "שלחו רמז");
      send.disabled = true;
      input.addEventListener("input", () => { send.disabled = !input.value.trim() || !!send.dataset.busy; });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (!send.disabled) void runPartyAction(send, () => sendPartyClueTransaction(db, ref(), me, party.n, input.value));
      });
      form.append(clueField(input), send);
      c.append(hint, createDial({ target: r.target, shutter: "peek" }).el, specLabels(r), badge, form);
    } else if (d.phase === "guess" && !giver) {
      const dial = createDial({ needle: r.guesses[me] ?? 50, icon: myIcon(), shutter: "closed" });
      const slider = document.createElement("input");
      slider.id = "party-guess";
      slider.type = "range";
      slider.className = "sr-only";
      slider.min = "0";
      slider.max = "100";
      slider.step = "1";
      slider.value = String(r.guesses[me] ?? 50);
      slider.setAttribute("aria-label", t("Your guess", "הניחוש שלך"));
      const value = document.createElement("p");
      value.id = "party-guess-value";
      value.className = "sr-only";
      const sync = () => {
        dial.setNeedle(Number(slider.value));
        value.textContent = t(`Your guess: ${slider.value}`, `הניחוש שלך: ${slider.value}`);
      };
      slider.addEventListener("input", sync);
      bindDial(dial, { enabled: () => !slider.disabled, onTick: tickDial, onMove: (v) => { slider.value = String(Math.round(v)); sync(); } });
      sync();
      const lock = document.createElement("button");
      lock.id = "party-lock";
      lock.className = "btn primary";
      lock.addEventListener("click", () => { void runPartyAction(lock, () => lockPartyGuessTransaction(db, ref(), me, party.n, Number(slider.value))); });
      c.append(slider, dial.el, specLabels(r), value, lock);
    } else if (d.phase === "reveal") {
      const dial = createDial({
        target: r.target,
        shutter: "closed",
        guesses: guessers.map((id) => ({ value: r.guesses[id], icon: safeAvatar(d.players[id].avatar), label: `${d.players[id].name}: ${r.guesses[id]}` })),
      });
      dial.el.classList.add("party-reveal");
      c.append(dial.el, specLabels(r));
      const points = document.createElement("div");
      points.className = "q-pts party-results";
      const targetLabel = document.createElement("p");
      targetLabel.textContent = t(`Target: ${r.target}`, `המטרה: ${r.target}`);
      points.append(targetLabel);
      (competitive ? party.order : guessers).forEach((id) => {
        const row = document.createElement("p");
        row.dataset.player = id;
        row.textContent = `${safeAvatar(d.players[id].avatar)} ${d.players[id].name}: ${id === r.giver ? t("clue bonus", "בונוס רמז") : r.guesses[id]} · +${formatPoints(party.awards[id])}`;
        points.append(row);
      });
      if (!competitive) {
        const team = document.createElement("p");
        team.textContent = t(`Together: +${formatPoints(party.awards[r.giver])}`, `ביחד: +${formatPoints(party.awards[r.giver])}`);
        points.append(team);
      }
      c.append(points);
      playReveal({
        id: `${d.code}:${party.n}`, dial, guess: r.target, score: $("party-score"), details: [points],
        pts: giver ? Math.round(party.awards[me]) : pointsFor(r.target, r.guesses[me]),
      });
      if (d.host === me) {
        const next = document.createElement("button");
        next.id = "party-next";
        next.className = "btn primary";
        next.textContent = party.n % partyQuestionCount(d) === 0 ? t("Round results", "סיכום סיבוב") : t("Next clue", "הרמז הבא");
        next.addEventListener("click", () => { void runPartyAction(next, () => advancePartyTransaction(db, ref(), me, party.n)); });
        c.append(next);
      }
    } else {
      const hint = document.createElement("p");
      hint.className = "hint";
      hint.textContent = d.phase === "clue" ? t("The target is secret. Your clue is on its way…", "המטרה סודית. עוד רגע מגיע הרמז…") : t("Watch who has locked their guess below.", "אפשר לראות למטה מי כבר נעל ניחוש.");
      c.append((giver ? spyDial(r.target) : createDial({ shutter: "closed" })).el, specLabels(r), ...(giver ? [spyHint()] : []), hint);
    }
    content.replaceChildren(c);
  }
  if (!revealPending) {
    $("party-score").textContent = competitive
      ? t(`You: ${formatPoints(party.scores[me] ?? 0)}`, `הניקוד שלך: ${formatPoints(party.scores[me] ?? 0)}`)
      : t(`Team: ${formatPoints(d.score)}`, `ביחד: ${formatPoints(d.score)}`);
    renderPartyStandings($("party-scores"), d);
  }
  const slider = document.getElementById("party-guess") as HTMLInputElement | null;
  const lock = document.getElementById("party-lock") as HTMLButtonElement | null;
  if (slider && lock) {
    slider.disabled = locked || !!lock.dataset.busy;
    lock.disabled = locked || !!lock.dataset.busy;
    lock.textContent = locked ? t("Guess locked ✓", "הניחוש ננעל ✓") : t("Lock guess", "נעילת ניחוש");
  }
  const send = document.getElementById("party-send") as HTMLButtonElement | null;
  if (send) send.disabled = !!send.dataset.busy || !(document.getElementById("party-clue") as HTMLInputElement).value.trim();
}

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
  const waitingOn = d.phase === "setup"
    ? Object.keys(d.players).filter((pid) => setupQList(d.setup!.q).some((it) => it.by === pid && !it.clue.trim()))
    : Object.keys(d.players).filter((pid) => { const next = setupQList(d.setup!.q).find((it) => it.answer == null); return next && next.by !== pid; });
  renderCast("collect-cast", d, waitingOn);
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
  const allDone = allCluesDone(d);
  setTurnStatus(
    "collect-status",
    cur !== -1 ? "action" : allDone ? "success" : "waiting",
    cur !== -1
      ? t("Your turn — write a clue", "התור שלך — כתבו רמז")
      : allDone
        ? t("All clues are in", "כל הרמזים בפנים")
        : t(`Waiting for ${partner?.name ?? "the other player"}…`, `מחכים ל${partner?.name ?? "השחקן השני"}…`),
  );
  $("skip-wrap").hidden = cur === -1;
  renderSkipDots(skips);
  if (cur !== -1) {
    const [key, it] = mine[cur];
    mountView(`clue:${st.startedAt}:${key}:${it.idx}`, () => clueCard(key, it, skips, st.startedAt));
  } else {
    mountView(`clues-done:${st.startedAt}`, () => {
      const c = div("q-card", waitingDots());
      c.classList.add("waiting-card");
      return c;
    });
  }
  paintScore("collect-score");
  $("collect-done").hidden = cur !== -1 && !allDone;
  $("collect-done").textContent = allDone
    ? t("All clues are in — starting the guessing stage…", "כל הרמזים בפנים — מתחילים בשלב הניחושים…")
    : t(`Waiting for ${partner?.name ?? "the other player"} to finish their clues…`, `מחכים ש${partner?.name ?? "השחקן השני"} יסיים את הרמזים…`);
}

const clueCard = (key: string, it: SetupItem, skips: number, startedAt: number): HTMLElement => {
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
  const syncSend = () => { send.disabled = !input.value.trim(); };
  input.addEventListener("input", () => {
    draftClues[key] = input.value;
    syncSend();
  });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) send.click(); });
  const skip = button("btn", t("Skip", "דלג"), async () => {
    pendingSkip = { code: roomCode!, pid: myPlayerId!, key, startedAt, idx: it.idx, button: skip };
    $("skip-confirm").hidden = false;
    $("btn-cancel-skip").focus();
  });
  skip.disabled = skips <= 0;
  syncSend();
  themeFor(it.left + it.right);
  setWaveSync(0);
  return div("q-card", hint, createDial({ target: it.target, shutter: "peek" }).el, specLabels(it), clueField(input), div("card-actions", send, skip));
};

/** The result of the guess that was just locked; auto-advances, or on Continue. */
const showAnswer = (d: RoomData, key: string, it: SetupItem) => {
  setTurnStatus("collect-status", "success", t("Moment of truth", "רגע האמת"));
  collectHeader(d, t("How did you do?", "איך יצא לך?"), t("Next question in a moment…", "השאלה הבאה עוד רגע…"));
  $("collect-done").hidden = true;
  mountView(`answer:${d.setup!.startedAt}:${key}`, () => {
    const guess = it.answer ?? 50;
    const guesser = Object.keys(d.players).find((p) => p !== it.by)!;
    const mine = guesser === myPlayerId;
    const dial = createDial({ needle: guess, icon: safeAvatar(d.players[guesser]?.avatar), target: it.target, shutter: mine ? "closed" : "open" });
    themeFor(it.left + it.right);
    const who = mine ? t("You", "אתה") : d.players[guesser]?.name ?? t("They", "השני");
    const p = pointsFor(it.target, guess);
    const points = para("points");
    const detail = para("q-pts", t(`${who} guessed ${guess} — target was ${it.target} → +${p} pts`, `${who} ניחש ${guess} — המטרה הייתה ${it.target} → +${p} נקודות`));
    const go = button("btn timed", t("Continue", "המשך"), async () => {
      revealUntil = 0;
      render();
    });
    go.style.setProperty("--wait", `${Math.max(0, revealUntil - Date.now())}ms`);
    const actions = div("card-actions", go);
    playReveal({ id: `${d.setup!.startedAt}:${key}`, dial, guess, pts: p, score: $("collect-score"), headline: points, details: [detail, actions], knowsTarget: !mine });
    return div("q-card", clueBox(it.clue, d.players[it.by]?.avatar), dial.el, specLabels(it), points, detail, actions);
  }, true);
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
      setTurnStatus("collect-status", "action", t("Your turn — aim the needle", "התור שלך — כוונו את המחט"));
      const cur = theirs.findIndex(([k]) => k === key);
      collectHeader(d, t("Your turn — guess the targets", "התור שלך — נחשו את המטרות"), t(`Guessing ${cur + 1} of ${theirs.length}`, `מנחש ${cur + 1} מתוך ${theirs.length}`));
      if (mountView(`guess:${st.startedAt}:${key}`, () => guessCard(key, it))) fx.turn();
    } else {
      setTurnStatus("collect-status", "waiting", t(`Waiting for ${guesser.name}…`, `מחכים ל${guesser.name}…`));
      collectHeader(d, t(`Waiting for ${guesser.name}…`, `מחכים ל${guesser.name}…`), "");
      mountView(`wait:${st.startedAt}:${key}`, () => {
        const title = para("hint", t(`${guesser.name} is answering…`, `${guesser.name} עונה…`));
        title.id = "waiting-title";
        themeFor(it.left + it.right);
        setWaveSync(0);
        const c = div("q-card", clueBox(it.clue, d.players[it.by]?.avatar), spyDial(it.target).el, specLabels(it), spyHint(), title, waitingDots());
        c.classList.add("waiting-card");
        return c;
      });
    }
  }
  paintScore("collect-score");
}

const guessCard = (key: string, it: SetupItem): HTMLElement => {
  themeFor(it.left + it.right);
  setWaveSync(0);
  const dial = createDial({ needle: draftGuesses[key] ?? 50, icon: myIcon(), shutter: "closed" });
  bindDial(dial, { enabled: () => true, label: dialLabel(), onTick: tickDial, onMove: (v) => { draftGuesses[key] = v; dial.setNeedle(v); } });
  const lock = button("btn primary", t("Lock guess", "נעילת ניחוש"), () =>
    updateDoc(ref(), { [`setup.q.${key}.answer`]: Math.round(draftGuesses[key] ?? 50), [`setup.q.${key}.answerAt`]: Date.now() }));
  return div("q-card", clueBox(it.clue, roomData?.players[it.by]?.avatar), dial.el, specLabels(it), para("hint small-hint", t("Turn the needle to where the target hides", "סובבו את המחט למקום שבו המטרה מתחבאת")), div("card-actions", lock));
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
  setTurnStatus("collect-status", "success", t("Round review", "סיכום הסיבוב"));
  setWaveSync(0.35);
  const items = setupQList(d.setup.q);
  const total = items.reduce((s, it) => s + pointsFor(it.target, it.answer ?? 50), 0);
  collectHeader(d, t("Review — how close were you?", "סיכום — כמה קרובים הייתם?"), t(`${items.length} questions · +${total} points`, `${items.length} שאלות · +${total} נקודות`));
  $("collect-done").hidden = true;
  mountView(`recap:${d.setup.startedAt}`, () => {
    const rows = items.map((it, i) => {
      const guess = it.answer ?? 50;
      const p = pointsFor(it.target, guess);
      const guesser = Object.keys(d.players).find((pid) => pid !== it.by)!;
      const dial = createDial({ needle: guess, icon: safeAvatar(d.players[guesser]?.avatar), target: it.target, shutter: "open" });
      const pts = document.createElement("b");
      pts.className = "recap-pts";
      pts.dataset.pts = String(p);
      pts.textContent = `+${p}`;
      const clue = document.createElement("span");
      clue.textContent = `“${it.clue}”`;
      const row = div("recap-row", dial.el, div("recap-copy", div("recap-head", clue, pts), specLabels(it)));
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

  if (revealPhase) {
    setTurnStatus("game-status", "success", t("Moment of truth", "רגע האמת"));
  } else if ((cluePhase && isGiver) || (guessPhase && isGuesser)) {
    setTurnStatus(
      "game-status",
      "action",
      cluePhase ? t("Your turn — write a clue", "התור שלך — כתבו רמז") : t("Your turn — aim the needle", "התור שלך — כוונו את המחט"),
    );
  } else {
    const activePlayer = cluePhase ? d.players[r.giver]?.name : d.players[r.guesser]?.name;
    setTurnStatus("game-status", "waiting", t(`Waiting for ${activePlayer ?? "the other player"}…`, `מחכים ל${activePlayer ?? "השחקן השני"}…`));
  }

  $("game-code").textContent = d.code;
  renderCast("game-cast", d, revealPhase ? [] : [cluePhase ? r.giver : r.guesser]);
  $("round-num").textContent = String(r.n);
  $("round-group").textContent = String(Math.max(1, Math.ceil(r.n / roundQuestionCount(d))));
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
    if ((cluePhase && isGiver) || (guessPhase && isGuesser)) fx.turn();
  }
  if (newQuestion) replay($("game-question"), "enter");

  if (r.n !== resetRoundN) {
    draftGuess = 50;
    resetRoundN = r.n;
  }
  const guessing = isGuesser && guessPhase;
  const dialKey = `${r.n}:${revealPhase ? "reveal" : isGiver ? (cluePhase ? "giver" : "spy") : guessing ? "guess" : "wait"}`;
  if (dialKey !== shownDial) {
    shownDial = dialKey;
    themeFor(r.left + r.right);
    if (!revealPhase) setWaveSync(0);
    const dial = isGiver && guessPhase ? spyDial(r.target) : createDial({
      needle: revealPhase ? r.guess ?? 50 : guessing ? draftGuess : undefined,
      icon: safeAvatar(d.players[r.guesser].avatar),
      target: isGiver || revealPhase ? r.target : undefined,
      shutter: isGiver ? (revealPhase ? "open" : "peek") : "closed",
    });
    dial.bar.id = "dial-bar";
    if (guessing) {
      dial.needle!.id = "guess-arrow";
      bindDial(dial, { enabled: () => roomData?.phase === "guess", label: dialLabel(), onTick: tickDial, onMove: (v) => { draftGuess = v; dial.setNeedle(v); } });
    } else if (isGiver && !revealPhase) dial.target!.id = "target-marker";
    $("game-dial").replaceChildren(dial.el);
    if (revealPhase && r.guess != null) {
      playReveal({
        id: `${d.code}:${r.n}`, dial, guess: r.guess, pts: pointsFor(r.target, r.guess), score: $("score"),
        headline: $("reveal-points"), details: [$("reveal-delta")], knowsTarget: isGiver,
      });
    }
  }
  if (isGiver) $("target-badge").textContent = t(`Target: ${r.target}`, `מטרה: ${r.target}`);
  if (revealPhase && r.guess != null) {
    $("reveal-clue").textContent = r.clue;
    $("reveal-delta").textContent = t(`Target ${r.target} vs guess ${r.guess} — off by ${Math.abs(r.target - r.guess)}`, `מטרה ${r.target} לעומת ניחוש ${r.guess} — במרחק ${Math.abs(r.target - r.guess)}`);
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
  $("btn-next").textContent = (r.n % roundQuestionCount(d) === 0) ? t("Finish round", "סיום סיבוב") : t("Next question", "שאלה הבאה");
  paintScore("score");
}

onTap("btn-continue", async () => {
  const d = roomData;
  if (!d) return;
  if (d.party) {
    await advancePartyTransaction(db, ref(), myPlayerId!, d.party.n, "summary");
    return;
  }
  const n = d.round?.n ?? (d.collective ? 0 : null);
  if (n != null) await continueTransaction(db, ref(), n);
});

onTap("btn-send", async () => {
  const input = $("clue-input") as HTMLInputElement;
  const clue = input.value.trim();
  if (!clue) { input.focus(); return; }
  await updateDoc(ref(), { phase: "guess", "round.clue": clue });
  input.value = "";
  input.dispatchEvent(new Event("input"));
});
clueField($("clue-input") as HTMLInputElement);
$("clue-input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) $("btn-send").click(); });

onTap("btn-lock", () => updateDoc(ref(), { phase: "reveal", "round.guess": Math.round(draftGuess) }));

onTap("btn-next", async () => {
  const n = roomData?.round?.n;
  if (n) await nextRoundTransaction(db, ref(), n);
});

/* moves the timed result on to the next question */
setInterval(() => {
  if (roomData?.collective && (roomData.phase === "guess" || roomData.phase === "reveal")) render();
}, 300);

watchKeyboard();
show("home");
