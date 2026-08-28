"use strict";

const CLEARS_KEY = "popn-medal.clears";
const MODE_KEY = "popn-medal.nameMode";
const THEME_KEY = "popn-medal.theme";

// medal: 0 = none, 1..9 = (black, bronze, silver) x (circle, diamond, star), 10 = gold star
const COLORS = ["black", "bronze", "silver"];
const SHAPES = ["circle", "diamond", "star"];

const state = {
  clears: loadClears(),
  nameMode: localStorage.getItem(MODE_KEY) === "title" ? "title" : "genre",
  level: null,          // current level data, or null on home
  sort: { col: "default", dir: 1 },
};

const cache = {};

const $app = document.getElementById("app");
const $title = document.getElementById("title");
const $back = document.getElementById("back");
const $modeToggle = document.getElementById("mode-toggle");
const $backdrop = document.getElementById("sheet-backdrop");
const $sheetSong = document.getElementById("sheet-song");
const $sheetOptions = document.getElementById("sheet-options");

function loadClears() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CLEARS_KEY));
    if (parsed && typeof parsed === "object") return parsed;
  } catch { /* corrupted storage: start empty */ }
  return {};
}

function saveClears() {
  localStorage.setItem(CLEARS_KEY, JSON.stringify(state.clears));
}

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ---------- medal rendering ----------

function medalParts(m) {
  if (m === 0) return { color: "none", shape: "circle" };
  if (m === 10) return { color: "gold", shape: "star" };
  return { color: COLORS[Math.floor((m - 1) / 3)], shape: SHAPES[(m - 1) % 3] };
}

function medalSvg(m) {
  const { color, shape } = medalParts(m);
  return `<svg class="medal m-${color}" viewBox="0 0 24 24" aria-hidden="true"><use href="#shape-${shape}"/></svg>`;
}

// ---------- routing ----------

window.addEventListener("hashchange", route);

async function route() {
  closeSheet();
  const m = location.hash.match(/^#\/lv(\d+)$/);
  try {
    if (m) {
      const data = await loadJson(`data/lv${m[1]}.json`);
      state.level = data;
      state.sort = { col: "default", dir: 1 };
      renderLevel();
    } else {
      state.level = null;
      renderHome(await loadJson("data/levels.json"));
    }
  } catch (err) {
    $app.innerHTML = `<p class="error">読み込みに失敗しました: ${esc(String(err))}</p>`;
  }
}

async function loadJson(path) {
  if (cache[path]) return cache[path];
  const res = await fetch(path);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (cache[path] = await res.json());
}

// ---------- home ----------

function renderHome(levels) {
  $title.textContent = "pop'n medal";
  $back.hidden = true;
  $modeToggle.hidden = true;
  $app.innerHTML = `<ul id="level-list">${levels
    .map((e) => `<li><a href="#/lv${e.level}">Lv${e.level} <span class="count">${e.count}曲</span></a></li>`)
    .join("")}</ul>
  <div id="data-tools">
    <button id="export-btn">エクスポート</button>
    <button id="import-btn">インポート</button>
  </div>`;
}

// ---------- clear data import / export ----------

const $dataBackdrop = document.getElementById("data-backdrop");
const $dataTitle = document.getElementById("data-title");
const $dataText = document.getElementById("data-text");
const $dataCopy = document.getElementById("data-copy");
const $dataApply = document.getElementById("data-apply");

function openDataModal(mode) {
  if (mode === "export") {
    $dataTitle.textContent = "エクスポート";
    $dataText.value = JSON.stringify(
      { app: "popn-medal", exported: new Date().toISOString().slice(0, 10), clears: state.clears },
      null,
      1
    );
    $dataText.readOnly = true;
  } else {
    $dataTitle.textContent = "インポート";
    $dataText.value = "";
    $dataText.placeholder = "エクスポートしたJSONを貼り付けてください";
    $dataText.readOnly = false;
  }
  $dataCopy.hidden = mode !== "export";
  $dataApply.hidden = mode !== "import";
  $dataBackdrop.hidden = false;
}

function closeDataModal() {
  $dataBackdrop.hidden = true;
}

$dataCopy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($dataText.value);
  } catch {
    $dataText.select(); // clipboard API unavailable: leave the text selected for manual copy
    return;
  }
  $dataCopy.textContent = "コピーしました";
  setTimeout(() => ($dataCopy.textContent = "コピー"), 1500);
});

$dataApply.addEventListener("click", () => {
  try {
    const parsed = JSON.parse($dataText.value);
    const clears = parsed?.clears ?? parsed; // accept the export envelope or a bare clears object
    const entries = Object.entries(clears ?? {}).filter(
      ([key, medal]) => typeof key === "string" && Number.isInteger(medal) && medal >= 1 && medal <= 10
    );
    if (entries.length === 0) throw new Error("クリア状況が見つかりません");
    if (!confirm(`${entries.length}件のクリア状況を読み込みます。現在のデータは上書きされます。`)) return;
    state.clears = Object.fromEntries(entries);
    saveClears();
    closeDataModal();
    alert(`${entries.length}件を読み込みました。`);
  } catch (err) {
    alert(`インポートに失敗しました: ${err.message}`);
  }
});

$dataBackdrop.addEventListener("click", (ev) => {
  if (ev.target === $dataBackdrop || ev.target.id === "data-close") closeDataModal();
});

// ---------- level page ----------

function displayName(song) {
  return state.nameMode === "genre" ? (song.genre ?? song.title) : song.title;
}

function nameHtml(song) {
  const name = esc(displayName(song)).replace(/Ⓤ/g, '<span class="upper">Ⓤ</span>');
  const type = song.type ? `<span class="type type-${song.type}">${song.type}</span>` : "";
  return `${name}${type}`;
}

// directed comparison by difficulty value; absent sorts last regardless of direction
function diffCompare(a, b, dir) {
  const av = a.diffValue === null ? null : parseFloat(a.diffValue);
  const bv = b.diffValue === null ? null : parseFloat(b.diffValue);
  if (av === null && bv === null) return 0;
  if (av === null) return 1;
  if (bv === null) return -1;
  return (av - bv) * dir;
}

function sortedSongs() {
  const songs = state.level.songs.map((s, i) => ({ ...s, i }));
  const { col, dir } = state.sort;
  if (col === "default") return songs;

  songs.sort((a, b) => {
    let cmp = 0;
    if (col === "name") {
      cmp = displayName(a).localeCompare(displayName(b), "ja") * dir;
    } else if (col === "diff") {
      cmp = diffCompare(a, b, dir);
    } else if (col === "medal") {
      cmp = ((state.clears[a.key] ?? 0) - (state.clears[b.key] ?? 0)) * dir
        || diffCompare(a, b, dir);
    }
    return cmp || a.i - b.i;
  });
  return songs;
}

function renderLevel() {
  const { level } = state.level;
  $title.textContent = `Lv${level}`;
  $back.hidden = false;
  $modeToggle.hidden = false;
  $modeToggle.textContent = state.nameMode === "genre" ? "表示: ジャンル" : "表示: 曲名";

  const { col, dir } = state.sort;
  const arrow = (c) => (col === c ? (dir === 1 ? " ▲" : " ▼") : "");
  const cls = (c) => (col === c ? ' class="sorted"' : "");
  const nameLabel = state.nameMode === "genre" ? "ジャンル" : "曲名";

  const rows = sortedSongs()
    .map((song) => {
      const m = state.clears[song.key] ?? 0;
      const diff = song.diffType
        ? `<span class="dt-${esc(song.diffType)}">${esc(song.diffType)}</span><span class="value">${esc(song.diffValue ?? "")}</span>`
        : `<span class="value">-</span>`;
      return `<tr>
        <td class="name">${nameHtml(song)}</td>
        <td class="diff">${diff}</td>
        <td class="medal-cell"><button class="medal-btn" data-key="${esc(song.key)}" aria-label="メダル選択">${medalSvg(m)}</button></td>
      </tr>`;
    })
    .join("");

  $app.innerHTML = `<table id="song-table">
    <thead><tr>
      <th data-sort="name"${cls("name")}>${nameLabel}${arrow("name")}</th>
      <th data-sort="diff"${cls("diff")}>難易度${arrow("diff")}</th>
      <th data-sort="medal"${cls("medal")}>メダル${arrow("medal")}</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content =
    theme === "light" ? "#ffffff" : "#23232d";
}

applyTheme(document.documentElement.dataset.theme); // sync the meta with the pre-paint choice

document.getElementById("theme-toggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  localStorage.setItem(THEME_KEY, next);
  applyTheme(next);
});

$modeToggle.addEventListener("click", () => {
  state.nameMode = state.nameMode === "genre" ? "title" : "genre";
  localStorage.setItem(MODE_KEY, state.nameMode);
  if (state.level) renderLevel();
});

$app.addEventListener("click", (ev) => {
  const th = ev.target.closest("th[data-sort]");
  if (th && state.level) {
    const col = th.dataset.sort;
    // asc -> desc -> default order
    if (state.sort.col !== col) state.sort = { col, dir: 1 };
    else if (state.sort.dir === 1) state.sort = { col, dir: -1 };
    else state.sort = { col: "default", dir: 1 };
    renderLevel();
    return;
  }

  const btn = ev.target.closest(".medal-btn");
  if (btn) {
    openSheet(btn.dataset.key);
    return;
  }

  if (ev.target.closest("#export-btn")) openDataModal("export");
  else if (ev.target.closest("#import-btn")) openDataModal("import");
});

// ---------- medal picker ----------

let sheetKey = null;

function openSheet(key) {
  const song = state.level.songs.find((s) => s.key === key);
  if (!song) return;
  sheetKey = key;
  const current = state.clears[key] ?? 0;

  let html = "";
  for (let m = 1; m <= 9; m++) {
    html += `<button data-medal="${m}"${m === current ? ' class="current"' : ""}>${medalSvg(m)}</button>`;
  }
  html += `<button data-medal="10" style="grid-column:3"${current === 10 ? ' class="current"' : ""}>${medalSvg(10)}</button>`;
  html += `<button data-medal="0" class="clear-btn${current === 0 ? " current" : ""}">クリア状況を消す</button>`;

  $sheetSong.innerHTML = nameHtml(song);
  $sheetOptions.innerHTML = html;
  $backdrop.hidden = false;
}

function closeSheet() {
  $backdrop.hidden = true;
  sheetKey = null;
}

$backdrop.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-medal]");
  if (btn) {
    const m = Number(btn.dataset.medal);
    if (m === 0) delete state.clears[sheetKey];
    else state.clears[sheetKey] = m;
    saveClears();
    closeSheet();
    renderLevel();
    return;
  }
  if (ev.target === $backdrop) closeSheet();
});

route();
