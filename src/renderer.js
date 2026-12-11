// Pulse Launcher — interface : accueil, bibliothèque, stats, fiche de jeu, paramètres.
const $ = (id) => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';

let games = [];
let view = 'home';
let filter = 'all';
let coversSearched = false;
const newsCache = new Map();
let settings = {};

const SOURCE_LABEL = {
  steam: 'Steam', epic: 'Epic Games', xbox: 'Xbox', ubisoft: 'Ubisoft', ea: 'EA',
  rockstar: 'Rockstar', battlenet: 'Battle.net', riot: 'Riot Games', wargaming: 'Wargaming', rsi: 'RSI', gog: 'GOG', manual: 'Mes jeux'
};
const PLATFORMS = ['steam', 'epic', 'xbox', 'ubisoft', 'ea', 'rockstar', 'battlenet', 'riot', 'wargaming', 'rsi', 'gog'];
const FILTER_TITLE = { all: 'Bibliothèque', fav: 'Favoris', hidden: 'Jeux masqués', updates: 'Mises à jour en attente', ...SOURCE_LABEL };

// =====================================================================
// Petits outils
// =====================================================================
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const svg = (tag, attrs = {}) => {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

function hue(str) {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function formatTime(ms) {
  if (!ms) return '0 min';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor(ms / 60000) % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`;
}

function ago(ts) {
  if (!ts) return 'Jamais';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return "À l'instant";
  if (s < 3600) return `Il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `Il y a ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  if (d === 1) return 'Hier';
  if (d < 30) return `Il y a ${d} jours`;
  return new Date(ts).toLocaleDateString('fr-FR');
}

const cssUrl = (u) => `url("${String(u).replace(/"/g, '%22')}")`;
const fallbackGradient = (name) => `linear-gradient(135deg, hsl(${hue(name)} 55% 28%), hsl(${hue(name) + 40} 50% 10%))`;

function showToast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => (t.hidden = true), 3500);
}

const store = {
  get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }
};

// Bulle d'info au survol (graphiques)
function tip(target, html) {
  target.addEventListener('mouseenter', () => {
    const t = $('tooltip');
    t.replaceChildren(...html());
    t.hidden = false;
  });
  target.addEventListener('mousemove', (e) => {
    const t = $('tooltip');
    const x = Math.min(e.clientX + 14, window.innerWidth - t.offsetWidth - 8);
    t.style.left = `${x}px`;
    t.style.top = `${e.clientY - t.offsetHeight - 12}px`;
  });
  target.addEventListener('mouseleave', () => { $('tooltip').hidden = true; });
}

const tipLines = (title, value) => [el('div', 'tt-title', title), el('div', 'tt-value', value)];

// =====================================================================
// Données
// =====================================================================
const visible = () => games.filter(g => !g.hidden);

async function refresh(rescan = false) {
  games = await window.api.list(rescan);
  await renderAll();

  // Jaquettes automatiques pour les autres plateformes (une fois par session)
  if (!coversSearched) {
    coversSearched = true;
    const missing = games.filter(g => g.needsCover).map(g => ({ id: g.id, name: g.name }));
    if (missing.length) {
      const res = await window.api.findCovers(missing);
      if (res && res.keyError) showToast('Clé SteamGridDB refusée : vérifie-la dans les Réglages.');
      games = await window.api.list(false);
      await renderAll();
    }
  }
}

async function launch(g, opts = {}) {
  Sound.launch();
  showToast(`Lancement de ${g.name}…`);
  const res = await window.api.launch(g.id, opts);
  if (res && res.error) showToast(res.error);
  refresh();
}

// =====================================================================
// Jaquette + carte
// =====================================================================
function makeArt(g) {
  const art = el('div', 'art');
  art.style.setProperty('--h', hue(g.name));

  const fallback = () => {
    art.querySelector('.cover')?.remove();
    if (g.icon) {
      const i = new Image();
      i.src = g.icon;
      i.className = 'icon';
      i.onerror = () => { i.remove(); art.prepend(el('span', 'initials', initials(g.name))); };
      art.prepend(i);
    } else {
      art.prepend(el('span', 'initials', initials(g.name)));
    }
  };

  if (g.cover) {
    const img = new Image();
    img.className = 'cover';
    img.alt = '';
    img.onerror = () => {
      if (g.coverFallback && !img.dataset.retry) {
        img.dataset.retry = '1';
        img.src = g.coverFallback;
      } else fallback();
    };
    img.src = g.cover;
    art.append(img);
  } else fallback();

  return art;
}

function card(g) {
  const c = el('div', 'card');
  if (g.hidden) c.classList.add('is-hidden');
  const art = makeArt(g);

  art.append(el('span', `badge ${g.source}`, SOURCE_LABEL[g.source]));
  if (g.favorite) { const f = el('span', 'fav-mark'); f.append(icon('starFill', 16)); art.append(f); }
  if (g.updatePending && settings.steamUpdates !== false) { const u = el('span', 'upd-mark'); u.append(icon('download', 13)); u.title = 'Mise à jour en attente sur Steam'; art.append(u); }

  const play = el('button', 'play');
  play.append(icon('play', 22));
  play.title = `Jouer à ${g.name}`;
  play.addEventListener('click', (e) => { e.stopPropagation(); launch(g); });
  art.append(play);

  const info = el('div', 'info');
  info.append(
    el('div', 'name', g.name),
    el('div', 'meta', g.playtime ? formatTime(g.playtime) : ago(g.lastPlayed))
  );

  c.append(art, info);
  c.addEventListener('click', () => openDetails(g.id));
  c.addEventListener('mouseenter', () => queueBackground(g));
  return c;
}

// =====================================================================
// Accueil
// =====================================================================
function kpi(value, label) {
  const s = el('div', 'stat');
  s.append(el('strong', null, value), el('span', null, label));
  return s;
}

function iconText(name, text, size = 18) {
  const frag = document.createDocumentFragment();
  frag.append(icon(name, size), document.createTextNode(text));
  return frag;
}

function btn(cls, iconName, text, onClick) {
  const b = el('button', cls);
  b.append(iconText(iconName, text));
  b.addEventListener('click', onClick);
  return b;
}

function renderHome() {
  const list = visible();
  const hero = $('hero');
  hero.replaceChildren();

  if (!list.length) {
    hero.classList.add('empty-hero');
    const content = el('div', 'hero-content');
    content.append(
      el('h1', null, 'Bienvenue sur Pulse'),
      el('p', null, "Aucun jeu trouvé pour l'instant. Ajoute un jeu avec le bouton +, ou installe-en un sur une de tes plateformes puis rescanne depuis la bibliothèque.")
    );
    hero.append(content);
    for (const id of ['kpis', 'recent', 'favs']) $(id).replaceChildren();
    return;
  }
  hero.classList.remove('empty-hero');

  const byRecent = [...list].sort((a, b) => b.lastPlayed - a.lastPlayed);
  const main = byRecent[0].lastPlayed ? byRecent[0] : (list.find(g => g.favorite) || list[0]);

  const bg = el('div', 'hero-bg');
  bg.style.backgroundImage = [main.hero, main.cover].filter(Boolean).map(cssUrl).concat(fallbackGradient(main.name)).join(', ');

  const content = el('div', 'hero-content');
  content.append(
    el('span', 'hero-tag', main.lastPlayed ? 'Reprendre la partie' : 'À découvrir'),
    el('h1', null, main.name)
  );
  const facts = el('div', 'hero-facts');
  const f1 = el('span', 'fact-i'); f1.append(iconText('clock', formatTime(main.playtime), 16));
  const f2 = el('span', 'fact-i', `Dernière session : ${ago(main.lastPlayed).toLowerCase()}`);
  facts.append(el('span', `badge static ${main.source}`, SOURCE_LABEL[main.source]), f1, f2);

  const btns = el('div', 'hero-btns');
  btns.append(
    btn('primary big', 'play', 'Jouer', () => launch(main)),
    btn('ghost big', 'info', 'Détails', () => openDetails(main.id)),
    btn('ghost big', 'dice', 'Au hasard', openWheel)
  );
  content.append(facts, btns);
  hero.append(bg, content);
  setBackground(main);

  const total = list.reduce((s, g) => s + (g.playtime || 0), 0);
  const top = [...list].sort((a, b) => b.playtime - a.playtime)[0];
  $('kpis').replaceChildren(
    kpi(String(list.length), 'jeux installés'),
    kpi(formatTime(total), 'de jeu au total'),
    kpi(top && top.playtime ? top.name : '—', 'ton jeu le plus joué'),
    kpi(String(list.filter(g => g.favorite).length), 'favoris')
  );

  const recent = byRecent.filter(g => g.lastPlayed && g.id !== main.id).slice(0, 10);
  const recentBox = $('recent');
  recentBox.classList.add('wide-row');
  recentBox.replaceChildren(...(recent.length ? recent.map(wideCard) : [el('p', 'muted', 'Lance des jeux et ils apparaîtront ici.')]));

  const favs = list.filter(g => g.favorite).sort((a, b) => a.name.localeCompare(b.name));
  $('favs').replaceChildren(...(favs.length ? favs.map(card) : [el('p', 'muted', 'Ouvre la fiche d’un jeu et ajoute-le à tes favoris.')]));
  renderUpdates();
  renderHomeExtras();
}

// Carte large avec la bannière du jeu (pour « Continuer à jouer »)
function wideCard(g) {
  const c = el('div', 'card wide');
  const art = el('div', 'art');
  art.style.setProperty('--h', hue(g.name));
  const url = g.hero || g.cover;
  if (url) {
    const img = new Image();
    img.className = 'cover';
    img.alt = '';
    img.onerror = () => {
      if (g.coverFallback && img.src !== g.coverFallback) img.src = g.coverFallback;
      else img.remove();
    };
    img.src = url;
    art.append(img);
  } else {
    art.append(el('span', 'initials', initials(g.name)));
  }
  art.append(el('div', 'shade'));
  const info = el('div', 'wide-info');
  info.append(el('div', 'name', g.name), el('div', 'meta', `${SOURCE_LABEL[g.source]} · ${ago(g.lastPlayed)}`));
  const play = el('button', 'play');
  play.append(icon('play', 20));
  play.title = `Jouer à ${g.name}`;
  play.addEventListener('click', (e) => { e.stopPropagation(); launch(g); });
  art.append(info, play);
  c.append(art);
  c.addEventListener('click', () => openDetails(g.id));
  c.addEventListener('mouseenter', () => queueBackground(g));
  return c;
}

// =====================================================================
// Bibliothèque
// =====================================================================
function renderLibrary() {
  const q = $('search').value.trim().toLowerCase();
  let list = filter === 'hidden' ? games.filter(g => g.hidden) : filter === 'updates' ? pendingUpdates() : visible();
  list = list.filter(g => g.name.toLowerCase().includes(q));
  if (filter === 'fav') list = list.filter(g => g.favorite);
  else if (!['all', 'hidden', 'updates'].includes(filter)) list = list.filter(g => g.source === filter);

  const sort = $('sort').value;
  list.sort((a, b) => {
    if (sort === 'az') return a.name.localeCompare(b.name);
    if (sort === 'time') return (b.playtime - a.playtime) || a.name.localeCompare(b.name);
    return (b.lastPlayed - a.lastPlayed) || a.name.localeCompare(b.name);
  });

  $('lib-title').textContent = FILTER_TITLE[filter];
  $('lib-sub').textContent = `${list.length} jeu${list.length > 1 ? 'x' : ''}${q ? ` pour « ${$('search').value.trim()} »` : ''}`;
  document.querySelectorAll('#chips .chip-f').forEach(c => c.classList.toggle('active', c.dataset.filter === filter));
  $('grid').replaceChildren(...list.map(card));

  const empty = $('empty');
  empty.hidden = list.length > 0;
  if (!list.length) {
    empty.textContent = q ? `Aucun jeu ne correspond à « ${q} ».`
      : filter === 'xbox' ? "Aucun jeu Xbox trouvé. Seuls les jeux installés avec l'appli Xbox (Game Pass / Microsoft Store) sont détectés."
      : filter === 'fav' ? 'Pas encore de favoris.'
      : filter === 'hidden' ? 'Aucun jeu masqué.'
      : 'Aucun jeu ici. Clique sur « + Ajouter un jeu » pour en ajouter un.';
  }
}

function renderCounts() {
  const list = visible();
  const counts = { all: list.length, fav: list.filter(g => g.favorite).length, hidden: games.filter(g => g.hidden).length };
  for (const s of [...PLATFORMS, 'manual']) counts[s] = list.filter(g => g.source === s).length;
  document.querySelectorAll('[data-count]').forEach(n => { n.textContent = counts[n.dataset.count] || ''; });

  // On n'affiche que les plateformes où tu as des jeux
  document.querySelectorAll('[data-platform]').forEach(b => {
    b.hidden = !counts[b.dataset.filter] && !b.classList.contains('active');
  });
  $('nav-hidden').hidden = !counts.hidden && filter !== 'hidden';
  const upd = pendingUpdates().length;
  const updCount = document.querySelector('[data-count="updates"]');
  if (updCount) updCount.textContent = upd || '';
  $('chip-updates').hidden = !upd && filter !== 'updates';
  announceUpdates();
}

// =====================================================================
// Stats
// =====================================================================
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function startOfWeek(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
const shortDate = (d) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }).replace('.', '');
const hoursLabel = (ms) => {
  const h = ms / 3600000;
  return h >= 10 ? `${Math.round(h)} h` : h >= 1 ? `${h.toFixed(1).replace('.', ',')} h` : `${Math.round(ms / 60000)} min`;
};

async function renderStats() {
  const { daily } = await window.api.stats();
  const dayTotal = (k) => Object.values(daily[k] || {}).reduce((a, b) => a + b, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // ----- Séries (jours avec au moins 5 min de jeu)
  const played = new Set(Object.keys(daily).filter(k => dayTotal(k) >= 5 * 60000));
  let current = 0;
  let d = played.has(dayKey(today)) ? today : addDays(today, -1);
  while (played.has(dayKey(d))) { current++; d = addDays(d, -1); }
  let best = 0;
  let run = 0;
  let prev = null;
  for (const k of [...played].sort()) {
    const day = new Date(`${k}T00:00:00`);
    run = prev && dayKey(addDays(prev, 1)) === k ? run + 1 : 1;
    best = Math.max(best, run);
    prev = day;
  }

  // ----- Semaines
  const thisWeek = startOfWeek(today);
  const weeks = [];
  for (let i = 11; i >= 0; i--) {
    const start = addDays(thisWeek, -7 * i);
    let ms = 0;
    for (let j = 0; j < 7; j++) ms += dayTotal(dayKey(addDays(start, j)));
    weeks.push({ start, ms });
  }
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  let monthMs = 0;
  for (let x = new Date(monthStart); x <= today; x = addDays(x, 1)) monthMs += dayTotal(dayKey(x));

  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
  $('stats-kpis').replaceChildren(
    kpi(formatTime(weeks[11].ms), 'cette semaine'),
    kpi(formatTime(monthMs), 'ce mois-ci'),
    kpi(`🔥 ${plural(current, 'jour')}`, 'série en cours'),
    kpi(plural(best, 'jour'), 'meilleure série')
  );

  drawWeeks(weeks);
  drawTop();
  drawCalendar(daily, dayTotal, today);
}

function drawWeeks(weeks) {
  const box = $('chart-weeks');
  const W = Math.max(480, box.clientWidth || 760);
  const H = 240;
  const pad = { l: 44, r: 8, t: 22, b: 30 };
  const max = Math.max(...weeks.map(w => w.ms), 3600000);
  const stepH = max <= 5 * 3600000 ? 1 : max <= 20 * 3600000 ? 5 : 10;
  const top = Math.ceil(max / 3600000 / stepH) * stepH * 3600000;
  const y = (ms) => pad.t + (H - pad.t - pad.b) * (1 - ms / top);
  const colW = (W - pad.l - pad.r) / weeks.length;
  const barW = Math.min(34, colW * 0.6);

  const s = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'svg-chart' });

  // Grille discrète
  for (let v = 0; v <= top; v += stepH * 3600000) {
    s.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: v ? 'grid-line' : 'base-line' }));
    const t = svg('text', { x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-label' });
    t.textContent = `${v / 3600000} h`;
    s.append(t);
  }

  weeks.forEach((w, i) => {
    const cx = pad.l + colW * i + colW / 2;
    const isNow = i === weeks.length - 1;
    if (w.ms > 0) {
      const x0 = cx - barW / 2;
      const y0 = Math.min(y(w.ms), y(0) - 3);
      const r = Math.min(4, (y(0) - y0) / 2);
      const d = `M${x0},${y(0)} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + barW - r} Q${x0 + barW},${y0} ${x0 + barW},${y0 + r} V${y(0)} Z`;
      s.append(svg('path', { d, class: isNow ? 'bar bar-now' : 'bar' }));
    }
    const lbl = svg('text', { x: cx, y: H - 10, 'text-anchor': 'middle', class: isNow ? 'axis-label strong' : 'axis-label' });
    lbl.textContent = isNow ? 'Cette sem.' : shortDate(w.start);
    s.append(lbl);

    // Zone de survol plus large que la barre
    const hit = svg('rect', { x: cx - colW / 2, y: pad.t, width: colW, height: H - pad.t - pad.b, class: 'hit' });
    tip(hit, () => tipLines(`Semaine du ${shortDate(w.start)}`, w.ms ? formatTime(w.ms) : 'Pas de jeu'));
    s.append(hit);
  });

  // Valeur affichée seulement sur la semaine en cours et le record
  const maxI = weeks.reduce((b, w, i) => (w.ms > weeks[b].ms ? i : b), 0);
  for (const i of new Set([maxI, weeks.length - 1])) {
    if (!weeks[i].ms) continue;
    const t = svg('text', { x: pad.l + colW * i + colW / 2, y: y(weeks[i].ms) - 7, 'text-anchor': 'middle', class: 'value-label' });
    t.textContent = hoursLabel(weeks[i].ms);
    s.append(t);
  }

  box.replaceChildren(s);
}

function drawTop() {
  const box = $('chart-top');
  const top = [...games].filter(g => g.playtime > 0).sort((a, b) => b.playtime - a.playtime).slice(0, 5);
  if (!top.length) {
    box.replaceChildren(el('p', 'muted', 'Joue un peu et ton classement apparaîtra ici.'));
    return;
  }
  const max = top[0].playtime;
  box.replaceChildren(...top.map((g, i) => {
    const row = el('div', 'top-row');
    const head = el('div', 'top-head');
    head.append(el('span', 'top-rank', `${i + 1}`), el('span', 'top-name', g.name), el('span', 'top-value', formatTime(g.playtime)));
    const track = el('div', 'top-track');
    const bar = el('div', 'top-bar');
    bar.style.width = `${Math.max(2, (g.playtime / max) * 100)}%`;
    track.append(bar);
    row.append(head, track);
    row.addEventListener('click', () => openDetails(g.id));
    return row;
  }));
}

function drawCalendar(daily, dayTotal, today) {
  const box = $('chart-cal');
  const WEEKS = 20;
  const cell = 14;
  const gap = 3;
  const left = 26;
  const topPad = 18;
  const start = addDays(startOfWeek(today), -7 * (WEEKS - 1));
  const W = left + WEEKS * (cell + gap);
  const H = topPad + 7 * (cell + gap) + 30;
  const level = (ms) => (ms <= 0 ? 0 : ms < 30 * 60000 ? 1 : ms < 90 * 60000 ? 2 : ms < 180 * 60000 ? 3 : 4);

  const s = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'svg-chart' });
  ['L', '', 'M', '', 'V', '', 'D'].forEach((l, i) => {
    if (!l) return;
    const t = svg('text', { x: 0, y: topPad + i * (cell + gap) + 11, class: 'axis-label' });
    t.textContent = l;
    s.append(t);
  });

  let lastMonth = -1;
  for (let w = 0; w < WEEKS; w++) {
    const weekStart = addDays(start, 7 * w);
    if (weekStart.getMonth() !== lastMonth) {
      lastMonth = weekStart.getMonth();
      const t = svg('text', { x: left + w * (cell + gap), y: 11, class: 'axis-label' });
      t.textContent = weekStart.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
      s.append(t);
    }
    for (let dIdx = 0; dIdx < 7; dIdx++) {
      const day = addDays(weekStart, dIdx);
      if (day > today) continue;
      const ms = dayTotal(dayKey(day));
      const r = svg('rect', {
        x: left + w * (cell + gap), y: topPad + dIdx * (cell + gap),
        width: cell, height: cell, rx: 3, class: `cal l${level(ms)}`
      });
      tip(r, () => tipLines(day.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }), ms ? formatTime(ms) : 'Pas de jeu'));
      s.append(r);
    }
  }

  // Légende
  const ly = H - 14;
  const lt = svg('text', { x: left, y: ly + 10, class: 'axis-label' });
  lt.textContent = 'Moins';
  s.append(lt);
  for (let i = 0; i <= 4; i++) s.append(svg('rect', { x: left + 40 + i * (cell + gap), y: ly, width: cell, height: cell, rx: 3, class: `cal l${i}` }));
  const lt2 = svg('text', { x: left + 40 + 5 * (cell + gap) + 4, y: ly + 10, class: 'axis-label' });
  lt2.textContent = 'Plus';
  s.append(lt2);

  box.replaceChildren(s);
}

// =====================================================================
// Rendu général
// =====================================================================
async function renderAll() {
  renderCounts();
  if (view === 'home') renderHome();
  else if (view === 'library') renderLibrary();
  else if (view === 'stats') await renderStats();
  else if (view === 'trophies') await renderTrophies();
  else if (view === 'backlog') await renderBacklog();
  checkTrophies();
  if (!$('details').hidden && openDetails.current) openDetails(openDetails.current);
}

// =====================================================================
// Fiche d'un jeu
// =====================================================================
function openDetails(id) {
  const g = games.find(x => x.id === id);
  const box = $('details');
  if (!g) { closeDetails(); return; }
  const sameGame = openDetails.current === id && !box.hidden;
  if (!sameGame) { Sound.open(); setBackground(g); }
  const scroll = sameGame ? box.querySelector('.modal')?.scrollTop || 0 : 0;
  openDetails.current = id;

  const modal = el('div', 'modal details');

  const banner = el('div', 'details-banner');
  const bannerEdit = el('button', 'banner-edit');
  bannerEdit.append(icon('landscape', 15), document.createTextNode('Changer le fond'));
  bannerEdit.addEventListener('click', async () => {
    if (await window.api.setHero(g.id)) { bgCurrent = null; await refresh(); setBackground(games.find(x => x.id === g.id)); }
  });
  banner.append(bannerEdit);
  banner.style.backgroundImage = [g.hero, g.cover].filter(Boolean).map(cssUrl).concat(fallbackGradient(g.name)).join(', ');

  const close = el('button', 'close', '✕');
  close.addEventListener('click', closeDetails);

  const body = el('div', 'details-body');
  const art = makeArt(g);
  art.classList.add('details-art');

  const info = el('div', 'details-info');
  const title = el('h1', null, g.name);
  title.title = 'Double-clic pour renommer';
  title.addEventListener('dblclick', () => startRename(g, title));

  const facts = el('div', 'facts');
  const fact = (label, value) => {
    const f = el('div', 'fact');
    f.append(el('span', null, label), el('strong', null, value));
    return f;
  };
  facts.append(
    fact('Plateforme', SOURCE_LABEL[g.source]),
    fact('Temps de jeu', g.playtime ? formatTime(g.playtime) : g.tracked ? '0 min' : 'Non suivi'),
    fact('Dernière session', ago(g.lastPlayed))
  );

  const actions = el('div', 'details-actions');
  const play = btn('primary big', 'play', 'Jouer', () => { closeDetails(); launch(g); });

  const action = (iconName, text, tipText, fn) => {
    const b = btn('ghost', iconName, text, fn);
    b.title = tipText;
    return b;
  };

  const favBtn = action(g.favorite ? 'starFill' : 'star', g.favorite ? 'Favori' : 'Ajouter aux favoris', 'Ajouter / retirer des favoris', async () => { await window.api.toggleFavorite(g.id); refresh(); });
  if (g.favorite) favBtn.classList.add('on');
  actions.append(
    play,
    favBtn,
    artButton(g, 'cover'),
    artButton(g, 'hero'),
    action('pencil', 'Renommer', 'Changer le nom affiché', () => startRename(g, title))
  );
  if (g.source === 'manual') {
    actions.append(action('settings', 'Modifier', 'Fichier, dossier, options de lancement', () => { closeDetails(); openGameConfig('edit', g); }));
  } else if (g.optsSupported) {
    const ob = action('settings', g.launchOpts ? 'Options de lancement ✓' : 'Options de lancement', 'Ajouter des options au lancement du jeu', () => { closeDetails(); openGameConfig('opts', g); });
    actions.append(ob);
  }
  if (g.folder) {
    actions.append(action('folder', 'Dossier', 'Ouvrir le dossier du jeu', async () => {
      const err = await window.api.openFolder(g.id);
      if (err) showToast(err);
    }));
  }
  actions.append(action(g.hidden ? 'eye' : 'eyeOff', g.hidden ? 'Afficher' : 'Masquer',
    g.hidden ? 'Remettre ce jeu dans la bibliothèque' : 'Cacher ce jeu (il reste installé)',
    async () => {
      await window.api.toggleHidden(g.id);
      showToast(g.hidden ? `${g.name} est de nouveau visible` : `${g.name} est masqué (retrouvable dans « Jeux masqués »)`);
      if (!g.hidden) closeDetails();
      refresh();
    }));
  if (g.source === 'manual') {
    const rm = action('trash', 'Retirer', 'Retirer ce jeu du launcher (ne le désinstalle pas)', async () => {
      await window.api.remove(g.id);
      closeDetails();
      showToast(`${g.name} retiré du launcher`);
      refresh();
    });
    rm.classList.add('danger');
    actions.append(rm);
  }

  info.append(el('span', `badge static ${g.source}`, SOURCE_LABEL[g.source]), title, facts, lifeBox(g), actions);
  const gstats = statsBox(g);
  body.append(art, info);

  // ----- Actus
  const news = el('div', 'news');
  news.append(el('h2', null, 'Actus et mises à jour'));
  const newsList = el('div', 'news-list');
  news.append(newsList);
  fillNews(g, newsList);

  modal.append(banner, body, ...(gstats ? [gstats] : []), news);
  const wrap = el('div', 'details-wrap');
  wrap.append(modal, close);
  box.replaceChildren(wrap);
  box.hidden = false;
  modal.scrollTop = scroll;
}

async function fillNews(g, list) {
  if (!g.hasNews) {
    list.replaceChildren(el('p', 'muted', "Pas d'actus disponibles pour ce jeu (elles viennent de Steam, et ce jeu n'y a pas été trouvé)."));
    return;
  }
  let res = newsCache.get(g.id);
  if (!res) {
    list.replaceChildren(el('p', 'muted', 'Chargement des actus…'));
    res = await window.api.news(g.id);
    if (!res.error) newsCache.set(g.id, res);
  }
  if (res.error) { list.replaceChildren(el('p', 'muted', res.error)); return; }
  if (!res.items.length) { list.replaceChildren(el('p', 'muted', 'Aucune actu récente.')); return; }

  list.replaceChildren(...res.items.map(n => {
    const item = el('button', 'news-item');
    const head = el('div', 'news-head');
    if (n.patch) head.append(el('span', 'news-tag', 'MAJ'));
    head.append(el('span', 'news-title', n.title));
    const meta = el('div', 'news-meta', `${ago(n.date)} · ${n.source}`);
    item.append(head, meta);
    if (n.text) item.append(el('p', 'news-text', n.text.length >= 280 ? `${n.text}…` : n.text));
    item.title = 'Lire en entier dans ton navigateur';
    item.addEventListener('click', () => window.api.openUrl(n.url));
    return item;
  }));
}

// Bouton « Jaquette » / « Fond » avec un petit menu (changer / revenir à l'image d'origine)
function artButton(g, kind) {
  const isCover = kind === 'cover';
  const custom = isCover ? g.customCover : g.customHero;
  const wrap = el('div', 'art-btn');
  const main = btn('ghost', isCover ? 'image' : 'landscape', isCover ? 'Jaquette' : 'Fond', async () => {
    const changed = isCover ? await window.api.setCover(g.id) : await window.api.setHero(g.id);
    if (changed !== false) { bgCurrent = null; await refresh(); if (!isCover) setBackground(games.find(x => x.id === g.id)); }
  });
  main.title = isCover ? 'Changer la jaquette (image verticale)' : 'Changer le fond (grande image en haut de la fiche et sur l’accueil)';
  wrap.append(main);
  if (custom) {
    const reset = el('button', 'ghost art-reset');
    reset.append(icon('refresh', 14));
    reset.title = isCover ? 'Revenir à la jaquette d’origine' : 'Revenir au fond d’origine';
    reset.addEventListener('click', async () => {
      await window.api.resetArt(g.id, kind);
      bgCurrent = null;
      showToast(isCover ? 'Jaquette d’origine remise' : 'Fond d’origine remis');
      await refresh();
    });
    wrap.append(reset);
  }
  return wrap;
}

function closeDetails() {
  $('details').hidden = true;
  openDetails.current = null;
}

function startRename(g, title) {
  const input = el('input', 'rename');
  input.value = g.name;
  title.replaceWith(input);
  input.focus();
  input.select();
  let finished = false;
  const finish = async (save) => {
    if (finished) return;
    finished = true;
    if (save && input.value.trim() !== g.name) {
      await window.api.rename(g.id, input.value);
      coversSearched = false;
      newsCache.delete(g.id);
    }
    refresh();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') { e.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
}

// =====================================================================
// Navigation
// =====================================================================
function goTo(v) {
  view = v;
  document.querySelectorAll('#nav button[data-view]').forEach(x => x.classList.toggle('active', x.dataset.view === v));
  for (const name of ['home', 'library', 'stats', 'trophies', 'backlog']) $(`view-${name}`).hidden = view !== name;
  renderAll();
}

$('nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-view]');
  if (b) goTo(b.dataset.view);
});

$('chips').addEventListener('click', (e) => {
  const c = e.target.closest('.chip-f');
  if (!c) return;
  filter = c.dataset.filter;
  renderCounts();
  renderLibrary();
});

$('search').addEventListener('input', () => {
  if (view !== 'library') goTo('library');
  else renderLibrary();
});
$('sort').addEventListener('change', () => { store.set('sort', $('sort').value); renderLibrary(); });

const applySize = () => $('grid').style.setProperty('--card-w', `${$('size').value}px`);
$('size').addEventListener('input', () => { applySize(); store.set('size', $('size').value); });

async function rescan() {
  showToast('Recherche de tes jeux…');
  coversSearched = false;
  epicData = null;
  dealsData = null;
  await refresh(true);
  showToast(`${visible().length} jeux trouvés`);
}
$('rescan').addEventListener('click', rescan);

// =====================================================================
// Ajouter un jeu / options de lancement
// =====================================================================
let cfgMode = 'add';      // add | edit | opts
let cfgGame = null;
let cfgCover = null;
const SCRIPT_EXT = /\.(bat|cmd|ps1)$/i;

function cfgPreview() {
  const file = $('cfg-file').value.trim().replace(/^"|"$/g, '');
  const args = $('cfg-args').value.trim();
  const cwd = $('cfg-cwd').value.trim().replace(/^"|"$/g, '');
  const box = $('cfg-cmd');
  $('cfg-hide-row').hidden = cfgMode === 'opts' ? !(cfgGame && cfgGame.exe && SCRIPT_EXT.test(cfgGame.exe)) : !SCRIPT_EXT.test(file);
  if (cfgMode === 'opts' && cfgGame && cfgGame.source === 'steam') {
    box.textContent = args ? `Steam lancera le jeu avec : ${args}` : 'Aucune option : le jeu se lance normalement.';
    return;
  }
  const target = cfgMode === 'opts' && cfgGame ? cfgGame.exe : file;
  if (!target) { box.textContent = ''; return; }
  let cmd;
  if (/\.(bat|cmd)$/i.test(target)) cmd = `cmd.exe /c "${target}"${args ? ` ${args}` : ''}`;
  else if (/\.ps1$/i.test(target)) cmd = `powershell -File "${target}"${args ? ` ${args}` : ''}`;
  else cmd = `"${target}"${args ? ` ${args}` : ''}`;
  box.textContent = `Commande lancée : ${cmd}${cwd ? `   ·   dans : ${cwd}` : ''}`;
}

function openGameConfig(mode, g = null) {
  cfgMode = mode;
  cfgGame = g;
  cfgCover = null;
  const o = (g && g.launchOpts) || {};
  $('cfg-title').textContent = mode === 'add' ? 'Ajouter un jeu' : mode === 'edit' ? `Modifier ${g.name}` : `Options de lancement · ${g.name}`;
  $('cfg-sub').textContent = mode === 'opts'
    ? (g.source === 'steam' ? 'Comme les « Options de lancement » de Steam (clic droit > Propriétés).' : 'Ces options s’ajoutent au lancement du jeu.')
    : 'Un programme, un émulateur, un jeu moddé ou un script : Pulse le lance comme tu le configures.';
  $('cfg-file').value = g && g.exe && mode === 'edit' ? g.exe : '';
  $('cfg-name').value = g && mode === 'edit' ? g.name : '';
  $('cfg-cwd').value = o.cwd || '';
  $('cfg-args').value = o.args || '';
  $('cfg-hide').checked = !!o.hideConsole;
  $('cfg-thumb').style.backgroundImage = 'none';
  $('cfg-file-row').hidden = mode === 'opts';
  $('cfg-name-row').hidden = mode === 'opts';
  $('cfg-cover-row').hidden = mode !== 'add';
  $('cfg-cwd-row').hidden = mode === 'opts' && g.source === 'steam';
  $('cfg-save').textContent = mode === 'add' ? 'Ajouter' : 'Enregistrer';
  cfgPreview();
  $('gamecfg').hidden = false;
  Sound.open();
  setTimeout(() => (mode === 'opts' ? $('cfg-args') : $('cfg-file')).focus(), 50);
}

$('add').addEventListener('click', () => openGameConfig('add'));
for (const id of ['cfg-file', 'cfg-args', 'cfg-cwd']) $(id).addEventListener('input', cfgPreview);
$('cfg-file').addEventListener('change', () => {
  const f = $('cfg-file').value.trim().replace(/^"|"$/g, '');
  if (f && !$('cfg-name').value.trim()) $('cfg-name').value = f.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  cfgPreview();
});
$('cfg-file-btn').addEventListener('click', async () => {
  const f = await window.api.pickFile();
  if (!f) return;
  $('cfg-file').value = f;
  $('cfg-file').dispatchEvent(new Event('change'));
});
$('cfg-cwd-btn').addEventListener('click', async () => {
  const d = await window.api.pickFolder();
  if (d) { $('cfg-cwd').value = d; cfgPreview(); }
});
$('cfg-cover-btn').addEventListener('click', async () => {
  const url = await window.api.pickImage();
  if (url) { cfgCover = url; $('cfg-thumb').style.backgroundImage = cssUrl(url); }
});
$('cfg-hide').addEventListener('change', cfgPreview);

$('cfg-save').addEventListener('click', async () => {
  const opts = { args: $('cfg-args').value, cwd: $('cfg-cwd').value, hideConsole: $('cfg-hide').checked };
  if (cfgMode === 'opts') {
    await window.api.setLaunchOpts(cfgGame.id, opts);
    $('gamecfg').hidden = true;
    showToast('Options de lancement enregistrées');
    refresh();
    return;
  }
  const res = await window.api.saveCustom({
    id: cfgMode === 'edit' ? cfgGame.id : undefined,
    exe: $('cfg-file').value,
    name: $('cfg-name').value,
    cover: cfgCover,
    ...opts
  });
  if (res.error) { showToast(res.error); return; }
  $('gamecfg').hidden = true;
  showToast(cfgMode === 'add' ? 'Jeu ajouté !' : 'Jeu modifié');
  coversSearched = false;
  await refresh();
  openDetails(res.id);
});

window.addEventListener('resize', () => { if (view === 'stats') renderStats(); });

// =====================================================================
// Apparence : thème, couleurs, fond, police, taille, densité, effets
// =====================================================================
const FONTS = {
  moderne: '"Segoe UI Variable Text", "Segoe UI", Inter, system-ui, sans-serif',
  gaming: 'Bahnschrift, "Segoe UI", system-ui, sans-serif',
  douce: '"Trebuchet MS", "Segoe UI", system-ui, sans-serif',
  retro: 'Consolas, "Cascadia Mono", "Courier New", monospace'
};
const FONTS_DISPLAY = {
  moderne: '"Segoe UI Variable Display", "Segoe UI", Inter, system-ui, sans-serif',
  gaming: 'Bahnschrift, "Segoe UI", system-ui, sans-serif',
  douce: '"Trebuchet MS", "Segoe UI", system-ui, sans-serif',
  retro: 'Consolas, "Cascadia Mono", "Courier New", monospace'
};
const ACCENTS = [
  ['#22d3ee', '#8b5cf6'], ['#f43f5e', '#f97316'], ['#22c55e', '#14b8a6'], ['#facc15', '#f97316'],
  ['#3b82f6', '#6366f1'], ['#ec4899', '#a855f7'], ['#f97316', '#ef4444'], ['#e2e8f0', '#94a3b8']
];

function applyAppearance() {
  const root = document.documentElement;
  const s = settings;
  if (!s.theme || s.theme === 'neon') root.removeAttribute('data-theme');
  else root.dataset.theme = s.theme;
  root.style.setProperty('--c1', s.customPrimary || '#22d3ee');
  root.style.setProperty('--c2', s.customSecondary || '#8b5cf6');

  // Police, arrondis
  root.style.setProperty('--font', FONTS[s.font] || FONTS.moderne);
  root.style.setProperty('--font-display', FONTS_DISPLAY[s.font] || FONTS_DISPLAY.moderne);
  const radius = Number.isFinite(Number(s.radius)) ? Number(s.radius) : 16;
  root.style.setProperty('--radius', `${radius}px`);
  root.style.setProperty('--radius-lg', `${Math.round(radius * 1.25)}px`);

  // Densité et effets
  const body = document.body;
  body.classList.toggle('compact', s.density === 'compacte');
  body.classList.toggle('no-glass', s.glass === false);
  body.classList.toggle('no-motion', s.motion === false);
  body.classList.toggle('no-glow', s.glow === false);

  // Fond
  root.style.setProperty('--bg-blur', `${s.bgBlur ?? 60}px`);
  root.style.setProperty('--bg-opacity', String(s.bgOpacity ?? 0.38));
  const mode = s.bgMode || 'game';
  body.classList.toggle('has-bg', mode !== 'none');
  const layers = document.querySelectorAll('.bg-layer');
  if (mode === 'none') {
    layers.forEach(l => l.classList.remove('on'));
    bgCurrent = null;
  } else if (mode === 'image') {
    bgCurrent = null;
    if (s.bgImage) showBgLayer(s.bgImage, true);
    else layers.forEach(l => l.classList.remove('on'));
  }

  // Taille de l'interface
  window.api.setZoom(s.zoom || 1);

  // Barre de titre Windows aux couleurs du thème
  const css = getComputedStyle(root);
  window.api.setTitleBar(css.getPropertyValue('--bg').trim(), css.getPropertyValue('--text').trim());

  Sound.configure(s.sounds !== false, s.volume ?? 0.5);
}

// Fond : deux calques qui se relaient pour un fondu enchaîné
let bgCurrent = null;
let bgLayer = 0;
let bgTimer = null;

function showBgLayer(url, force = false) {
  if (!url || (url === bgCurrent && !force)) return;
  bgCurrent = url;
  const layers = document.querySelectorAll('.bg-layer');
  const next = layers[bgLayer = 1 - bgLayer];
  const img = new Image();
  img.onload = () => {
    if (bgCurrent !== url) return;
    next.style.backgroundImage = cssUrl(url);
    next.classList.add('on');
    layers[1 - bgLayer].classList.remove('on');
  };
  img.src = url;
}

function setBackground(g) {
  if ((settings.bgMode || 'game') !== 'game' || !g) return;
  showBgLayer(g.hero || g.cover);
}

function queueBackground(g) {
  clearTimeout(bgTimer);
  bgTimer = setTimeout(() => setBackground(g), 220);
}

// Sons au survol et au clic
let hoverEl = null;
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest('.card, #nav button, .chip, .news-item, .trophy, .set-nav button');
  if (t && t !== hoverEl) Sound.hover();
  hoverEl = t;
});
document.addEventListener('mousedown', (e) => {
  if (e.target.closest('button:not(.play):not(.wheel-hub)')) Sound.click();
});

// =====================================================================
// Réglages (page à catégories, façon Discord)
// =====================================================================
async function saveSetting(key, value) {
  settings[key] = value;
  await window.api.setSetting(key, value);
}

// Changement en direct : on applique tout de suite, on enregistre un peu après
const saveTimers = {};
function liveSetting(key, value) {
  settings[key] = value;
  applyAppearance();
  clearTimeout(saveTimers[key]);
  saveTimers[key] = setTimeout(() => window.api.setSetting(key, value), 300);
}

function showSetPage(cat) {
  document.querySelectorAll('#set-nav button').forEach(b => b.classList.toggle('active', b.dataset.cat === cat));
  document.querySelectorAll('.set-page').forEach(p => { p.hidden = p.dataset.page !== cat; });
  document.querySelector('.set-content').scrollTop = 0;
}
$('set-nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-cat]');
  if (b) showSetPage(b.dataset.cat);
});

const segActive = (id, attr, value) => document.querySelectorAll(`#${id} button`).forEach(b => b.classList.toggle('active', b.dataset[attr] === value));

function syncSettingsUI() {
  const s = settings;
  document.querySelectorAll('#theme-chips .chip').forEach(c => c.classList.toggle('active', c.dataset.theme === (s.theme || 'neon')));
  $('set-c1').value = s.customPrimary || '#22d3ee';
  $('set-c2').value = s.customSecondary || '#8b5cf6';
  document.querySelectorAll('#accents button').forEach(b => b.classList.toggle('active', s.theme === 'perso' && b.dataset.c1 === s.customPrimary && b.dataset.c2 === s.customSecondary));

  segActive('bg-mode', 'mode', s.bgMode || 'game');
  $('bg-pick').hidden = (s.bgMode || 'game') !== 'image';
  $('bg-thumb').style.backgroundImage = s.bgImage ? cssUrl(s.bgImage) : 'none';
  $('set-blur').value = s.bgBlur ?? 60;
  $('out-blur').textContent = `${s.bgBlur ?? 60} px`;
  $('set-opacity').value = s.bgOpacity ?? 0.38;
  $('out-opacity').textContent = `${Math.round((s.bgOpacity ?? 0.38) * 100)} %`;

  segActive('font-chips', 'font', s.font || 'moderne');
  $('set-zoom').value = s.zoom || 1;
  $('out-zoom').textContent = `${Math.round((s.zoom || 1) * 100)} %`;
  segActive('set-density', 'density', s.density || 'confortable');
  $('set-radius').value = s.radius ?? 16;
  $('out-radius').textContent = `${s.radius ?? 16} px`;

  $('set-glass').checked = s.glass !== false;
  $('set-motion').checked = s.motion !== false;
  $('set-glow').checked = s.glow !== false;

  $('set-sounds').checked = s.sounds !== false;
  $('set-volume').value = s.volume ?? 0.5;
  $('out-volume').textContent = `${Math.round((s.volume ?? 0.5) * 100)} %`;

  $('set-break').checked = s.breakReminder !== false;
  $('set-break-min').value = String(s.breakMinutes || 120);
  $('set-steam-updates').checked = s.steamUpdates !== false;
  $('set-minimize').checked = !!s.minimizeOnLaunch;

  $('set-sgdb').value = s.sgdbKey || '';
  $('set-wot-nick').value = s.wotNick || '';
  $('set-wot-region').value = s.wotRegion || 'eu';
  $('set-wg-appid').value = s.wgAppId || '';
  $('set-steamkey').value = s.steamApiKey || '';
  $('set-val-id').value = s.valRiotId || '';
  $('set-val-region').value = s.valRegion || 'eu';
  $('set-henrik-key').value = s.henrikKey || '';
  $('set-steamid').value = s.steamId || '';

  $('set-tray').checked = s.closeToTray !== false;
  $('set-login').checked = !!s.openAtLogin;
  $('version').textContent = `Pulse Launcher v${s.version}`;
}

// Pastilles de couleurs d'accent
$('accents').replaceChildren(...ACCENTS.map(([c1, c2]) => {
  const b = el('button', 'accent');
  b.dataset.c1 = c1;
  b.dataset.c2 = c2;
  b.style.background = `linear-gradient(135deg, ${c1}, ${c2})`;
  b.title = 'Appliquer ces couleurs';
  return b;
}));
$('accents').addEventListener('click', async (e) => {
  const b = e.target.closest('.accent');
  if (!b) return;
  settings.customPrimary = b.dataset.c1;
  settings.customSecondary = b.dataset.c2;
  settings.theme = 'perso';
  applyAppearance();
  syncSettingsUI();
  await saveSetting('customPrimary', b.dataset.c1);
  await saveSetting('customSecondary', b.dataset.c2);
  await saveSetting('theme', 'perso');
  await window.api.setFlag('themeChanged', true);
});

$('open-settings').addEventListener('click', async () => {
  settings = await window.api.getSettings();
  syncSettingsUI();
  showSetPage('apparence');
  $('settings').hidden = false;
  Sound.open();
});

$('theme-chips').addEventListener('click', async (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  await saveSetting('theme', chip.dataset.theme);
  if (chip.dataset.theme !== 'neon') await window.api.setFlag('themeChanged', true);
  applyAppearance();
  syncSettingsUI();
  refresh();
});
$('set-c1').addEventListener('input', (e) => { liveSetting('theme', 'perso'); liveSetting('customPrimary', e.target.value); syncSettingsUI(); });
$('set-c2').addEventListener('input', (e) => { liveSetting('theme', 'perso'); liveSetting('customSecondary', e.target.value); syncSettingsUI(); });

// Fond
$('bg-mode').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-mode]');
  if (!b) return;
  if (b.dataset.mode === 'image' && !settings.bgImage) {
    const url = await window.api.pickImage();
    if (!url) return;
    await saveSetting('bgImage', url);
  }
  await saveSetting('bgMode', b.dataset.mode);
  bgCurrent = null;
  applyAppearance();
  syncSettingsUI();
  if (b.dataset.mode === 'game') renderAll();
});
$('bg-choose').addEventListener('click', async () => {
  const url = await window.api.pickImage();
  if (!url) return;
  await saveSetting('bgImage', url);
  await saveSetting('bgMode', 'image');
  applyAppearance();
  syncSettingsUI();
});
$('set-blur').addEventListener('input', (e) => { liveSetting('bgBlur', Number(e.target.value)); $('out-blur').textContent = `${e.target.value} px`; });
$('set-opacity').addEventListener('input', (e) => { liveSetting('bgOpacity', Number(e.target.value)); $('out-opacity').textContent = `${Math.round(e.target.value * 100)} %`; });

// Texte et affichage
$('font-chips').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-font]');
  if (!b) return;
  liveSetting('font', b.dataset.font);
  syncSettingsUI();
});
$('set-zoom').addEventListener('change', (e) => { liveSetting('zoom', Number(e.target.value)); $('out-zoom').textContent = `${Math.round(e.target.value * 100)} %`; });
$('set-zoom').addEventListener('input', (e) => { $('out-zoom').textContent = `${Math.round(e.target.value * 100)} %`; });
$('set-density').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-density]');
  if (!b) return;
  liveSetting('density', b.dataset.density);
  syncSettingsUI();
});
$('set-radius').addEventListener('input', (e) => { liveSetting('radius', Number(e.target.value)); $('out-radius').textContent = `${e.target.value} px`; });

// Effets
$('set-glass').addEventListener('change', (e) => liveSetting('glass', e.target.checked));
$('set-motion').addEventListener('change', (e) => liveSetting('motion', e.target.checked));
$('set-glow').addEventListener('change', (e) => liveSetting('glow', e.target.checked));

// Sons
$('set-sounds').addEventListener('change', async (e) => { await saveSetting('sounds', e.target.checked); applyAppearance(); Sound.click(); });
$('set-volume').addEventListener('input', (e) => { settings.volume = Number(e.target.value); applyAppearance(); $('out-volume').textContent = `${Math.round(e.target.value * 100)} %`; });
$('set-volume').addEventListener('change', (e) => { saveSetting('volume', Number(e.target.value)); Sound.win(); });

// Pendant le jeu
$('set-break').addEventListener('change', (e) => saveSetting('breakReminder', e.target.checked));
$('set-break-min').addEventListener('change', (e) => saveSetting('breakMinutes', Number(e.target.value)));
$('set-steam-updates').addEventListener('change', async (e) => { await saveSetting('steamUpdates', e.target.checked); renderAll(); });
$('set-minimize').addEventListener('change', (e) => saveSetting('minimizeOnLaunch', e.target.checked));

// Steam et jaquettes
document.querySelectorAll('[data-url]').forEach(b => b.addEventListener('click', () => window.api.openUrl(b.dataset.url)));
$('set-sgdb').addEventListener('change', async (e) => {
  await saveSetting('sgdbKey', e.target.value.trim());
  if (e.target.value.trim()) { showToast('Clé enregistrée : recherche des jaquettes…'); coversSearched = false; refresh(); }
});
$('set-steamid').addEventListener('change', async (e) => {
  await saveSetting('steamId', e.target.value.trim());
  dealsData = null;
  loadHomeExtras(true);
});

// Comptes de jeu
for (const [id, key] of [['set-wot-nick', 'wotNick'], ['set-wot-region', 'wotRegion'], ['set-wg-appid', 'wgAppId'], ['set-steamkey', 'steamApiKey'], ['set-val-id', 'valRiotId'], ['set-val-region', 'valRegion'], ['set-henrik-key', 'henrikKey']]) {
  $(id).addEventListener('change', async (e) => {
    await saveSetting(key, e.target.value.trim());
    gameStatsCache.clear();
    showToast('Enregistré : les stats seront rechargées à la prochaine ouverture d’une fiche.');
  });
}

// Général
$('set-tray').addEventListener('change', (e) => saveSetting('closeToTray', e.target.checked));
$('set-login').addEventListener('change', (e) => saveSetting('openAtLogin', e.target.checked));
$('set-rescan').addEventListener('click', () => { $('settings').hidden = true; rescan(); });

// =====================================================================
// Mises à jour Steam en attente
// =====================================================================
const pendingUpdates = () => (settings.steamUpdates === false ? [] : visible().filter(g => g.updatePending));
const fmtSize = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1).replace('.', ',')} Go` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} Mo` : '');

function renderUpdates() {
  const list = pendingUpdates();
  $('updates-block').hidden = !list.length;
  $('updates-list').replaceChildren(...list.map(g => {
    const row = el('div', 'upd');
    const art = makeArt(g);
    art.classList.add('upd-art');
    const txt = el('div', 'upd-txt');
    txt.append(el('div', 'name', g.name), el('div', 'meta', g.updateSize ? `Mise à jour de ${fmtSize(g.updateSize)} à télécharger` : 'Mise à jour à télécharger'));
    row.append(art, txt);
    row.addEventListener('click', () => openDetails(g.id));
    return row;
  }));
}
$('open-steam-dl').addEventListener('click', () => window.api.openSteamDownloads());

let updatesAnnounced = false;
function announceUpdates() {
  if (updatesAnnounced) return;
  const n = pendingUpdates().length;
  if (!n) return;
  updatesAnnounced = true;
  setTimeout(() => showToast(`${n} jeu${n > 1 ? 'x' : ''} Steam ${n > 1 ? 'ont' : 'a'} une mise à jour en attente`), 3500);
}

// =====================================================================
// Roue « À quoi je joue ? »
// =====================================================================
let wheelGames = [];
let wheelAngle = 0;
let wheelSpinning = false;

function wheelPool() {
  let pool = visible();
  if ($('wheel-favs').checked) pool = pool.filter(g => g.favorite);
  if ($('wheel-new').checked) pool = pool.filter(g => g.playtime < 5 * 3600000);
  return pool;
}

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function buildWheel() {
  const s = $('wheel-svg');
  wheelGames = shuffle(wheelPool()).slice(0, 12);
  s.replaceChildren();
  $('wheel-result').hidden = true;
  $('wheel-spin').disabled = wheelGames.length < 2;

  if (wheelGames.length < 2) {
    s.append(svg('circle', { r: 200, class: 'seg2' }));
    const t = svg('text', { 'text-anchor': 'middle', y: 140, class: 'seg-label' });
    t.textContent = 'Pas assez de jeux pour ces filtres';
    s.append(t);
    return;
  }

  const n = wheelGames.length;
  const R = 200;
  const step = (2 * Math.PI) / n;
  wheelGames.forEach((g, i) => {
    const a0 = -Math.PI / 2 + i * step;
    const a1 = a0 + step;
    const d = `M0,0 L${R * Math.cos(a0)},${R * Math.sin(a0)} A${R},${R} 0 0 1 ${R * Math.cos(a1)},${R * Math.sin(a1)} Z`;
    s.append(svg('path', { d, class: `seg${n % 2 && i === n - 1 ? 2 : i % 4} seg-line` }));
    const mid = ((a0 + step / 2) * 180) / Math.PI;
    const label = svg('text', { transform: `rotate(${mid}) translate(${R * 0.6},5)`, 'text-anchor': 'middle', class: 'seg-label' });
    label.textContent = g.name.length > 15 ? `${g.name.slice(0, 14)}…` : g.name;
    s.append(label);
  });
  s.append(svg('circle', { r: R, class: 'rim' }));
}

function openWheel() {
  wheelAngle = 0;
  const s = $('wheel-svg');
  s.style.transition = 'none';
  s.style.transform = 'rotate(0deg)';
  buildWheel();
  $('wheel').hidden = false;
  Sound.open();
}

function currentWheelAngle() {
  const m = getComputedStyle($('wheel-svg')).transform;
  if (!m || m === 'none') return 0;
  const [a, b] = m.slice(7, -1).split(',').map(Number);
  return (Math.atan2(b, a) * 180) / Math.PI;
}

function spinWheel() {
  if (wheelSpinning || wheelGames.length < 2) return;
  wheelSpinning = true;
  $('wheel-spin').disabled = true;
  $('wheel-result').hidden = true;

  const n = wheelGames.length;
  const seg = 360 / n;
  const winner = Math.floor(Math.random() * n);
  const jitter = (Math.random() - 0.5) * seg * 0.7;
  const target = (((-(winner + 0.5) * seg + jitter - wheelAngle) % 360) + 360) % 360;
  wheelAngle += 360 * 6 + target;

  const s = $('wheel-svg');
  s.style.transition = 'transform 5.2s cubic-bezier(.12,.72,.08,1)';
  s.style.transform = `rotate(${wheelAngle}deg)`;

  // Petit "tic" à chaque case qui passe sous la flèche
  let lastSeg = null;
  const ticker = () => {
    if (!wheelSpinning) return;
    const a = ((currentWheelAngle() % 360) + 360) % 360;
    const idx = Math.floor(a / seg);
    if (lastSeg !== null && idx !== lastSeg) Sound.tick();
    lastSeg = idx;
    requestAnimationFrame(ticker);
  };
  requestAnimationFrame(ticker);

  s.addEventListener('transitionend', () => {
    wheelSpinning = false;
    $('wheel-spin').disabled = false;
    showWheelResult(wheelGames[winner]);
  }, { once: true });
}

function showWheelResult(g) {
  Sound.win();
  const box = $('wheel-result');
  const info = el('div', 'info');
  info.append(
    el('div', 'meta', 'La roue a choisi…'),
    el('div', 'name', g.name),
    el('div', 'meta', `${SOURCE_LABEL[g.source]} · ${g.playtime ? formatTime(g.playtime) : 'jamais joué'}`)
  );
  const btns = el('div', 'wheel-result-btns');
  const play = el('button', 'primary', '▶ Jouer');
  play.addEventListener('click', () => { $('wheel').hidden = true; launch(g, { fromWheel: true }); });
  const again = el('button', 'ghost', '↻ Relancer');
  again.addEventListener('click', spinWheel);
  btns.append(play, again);
  box.replaceChildren(makeArt(g), info, btns);
  box.hidden = false;
  setBackground(g);
}

$('open-wheel').addEventListener('click', openWheel);
$('wheel-spin').addEventListener('click', spinWheel);
$('wheel-favs').addEventListener('change', () => { if (!wheelSpinning) buildWheel(); });
$('wheel-new').addEventListener('change', () => { if (!wheelSpinning) buildWheel(); });

// =====================================================================
// Trophées
// =====================================================================
let trophyCheckRunning = false;
let firstTrophyCheck = true;

function medal(t) {
  const m = el('div', `medal tier-${t.tier}`, t.icon);
  return m;
}

async function renderTrophies() {
  const st = await window.api.stats();
  const list = trophyProgress(games, st);
  const done = list.filter(t => t.unlocked).length;
  const box = $('trophies');

  const summary = el('div', 'trophy-summary');
  const bar = el('div', 'tprog');
  const fill = el('div');
  fill.style.width = `${(done / list.length) * 100}%`;
  bar.append(fill);
  const label = el('div');
  label.append(el('strong', null, `${done} / ${list.length}`), el('div', 'muted small', 'trophées débloqués'));
  summary.append(label, bar);

  const parts = [summary];
  for (const cat of [...new Set(list.map(t => t.cat))]) {
    parts.push(el('div', 'trophy-cat', cat));
    const grid = el('div', 'trophy-grid');
    for (const t of list.filter(x => x.cat === cat)) {
      const card = el('div', `trophy tier-${t.tier} ${t.unlocked ? 'unlocked' : 'locked'}`);
      const body = el('div', 't-body');
      body.append(el('div', 't-name', t.name), el('div', 't-desc', t.desc));
      const foot = el('div', 't-foot');
      if (t.unlocked) {
        foot.append(el('span', null, `${TIER_LABEL[t.tier]} · ${t.unlockedAt ? `débloqué ${ago(t.unlockedAt).toLowerCase()}` : 'débloqué'}`));
      } else {
        const p = el('div', 'tprog');
        const f = el('div');
        f.style.width = `${Math.min(100, (t.value / t.goal) * 100)}%`;
        p.append(f);
        const shown = t.unit ? `${Math.floor(t.value)} / ${t.goal} ${t.unit}` : `${Math.floor(t.value)} / ${t.goal}`;
        foot.append(p, el('span', null, shown));
      }
      body.append(foot);
      card.append(medal(t), body);
      grid.append(card);
    }
    parts.push(grid);
  }
  box.replaceChildren(...parts);
}

async function checkTrophies() {
  if (trophyCheckRunning || !games.length) return;
  trophyCheckRunning = true;
  try {
    const st = await window.api.stats();
    const list = trophyProgress(games, st);
    const done = list.filter(t => t.unlocked).length;
    const counter = document.querySelector('[data-count="trophies"]');
    if (counter) counter.textContent = `${done}/${list.length}`;

    const fresh = list.filter(t => t.unlocked && !t.unlockedAt);
    if (fresh.length) {
      await window.api.unlockBadges(fresh.map(t => t.id));
      // Au tout premier lancement on évite une avalanche de notifications
      const shown = firstTrophyCheck && fresh.length > 3 ? fresh.slice(0, 1) : fresh;
      showUnlocks(shown, fresh.length - shown.length);
      if (view === 'trophies') renderTrophies();
    }
  } finally {
    firstTrophyCheck = false;
    trophyCheckRunning = false;
  }
}

const unlockQueue = [];
let unlockShowing = false;

function showUnlocks(list, extra = 0) {
  unlockQueue.push(...list.map((t, i) => ({ t, extra: i === list.length - 1 ? extra : 0 })));
  if (!unlockShowing) nextUnlock();
}

function nextUnlock() {
  const item = unlockQueue.shift();
  const box = $('unlock');
  if (!item) { box.hidden = true; unlockShowing = false; return; }
  unlockShowing = true;
  const { t, extra } = item;
  box.className = `tier-${t.tier}`;
  const text = el('div');
  text.append(
    el('small', null, `Trophée ${TIER_LABEL[t.tier]} débloqué !`),
    el('strong', null, t.name),
    ...(extra ? [el('div', 'muted small', `+ ${extra} autre${extra > 1 ? 's' : ''} : va voir tes trophées`)] : [])
  );
  box.replaceChildren(medal(t), text);
  box.hidden = false;
  box.style.animation = 'none';
  void box.offsetWidth; // relance l'animation
  box.style.animation = '';
  Sound.trophy();
  setTimeout(nextUnlock, 4200);
}

$('unlock').addEventListener('click', () => {
  document.querySelector('[data-view="trophies"]').click();
});

// Fermer les fenêtres (clic à côté, ✕ ou Échap)
for (const id of ['details', 'settings', 'wheel', 'cardm', 'gamecfg']) {
  $(id).addEventListener('click', (e) => {
    if (e.target.id === id || e.target.hasAttribute('data-close')) {
      if (id === 'details') closeDetails(); else $(id).hidden = true;
      if (id === 'wheel') wheelSpinning = false;
    }
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('details').hidden) closeDetails();
    $('settings').hidden = true;
    $('wheel').hidden = true;
    wheelSpinning = false;
    $('recap').hidden = true;
    $('cardm').hidden = true;
    $('gamecfg').hidden = true;
  }
  if (e.ctrlKey && ['f', 'k'].includes(e.key.toLowerCase())) {
    e.preventDefault();
    $('search').focus();
    $('search').select();
  }
});

// =====================================================================
// Accueil : jeux gratuits Epic + promos de la liste de souhaits Steam
// =====================================================================
let epicData = null;
let dealsData = null;
let extrasLoading = false;

async function loadHomeExtras(force = false) {
  if (extrasLoading) return;
  extrasLoading = true;
  try {
    const [e, d] = await Promise.all([window.api.epicFree(), window.api.steamDeals(force)]);
    epicData = e;
    dealsData = d;
  } finally {
    extrasLoading = false;
  }
  if (view === 'home') renderHomeExtras();
}

const shortDay = (ts) => new Date(ts).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');

function dealCard({ image, title, badge, badgeCls, old, price, note, url }) {
  const c = el('div', 'card wide deal');
  const art = el('div', 'art');
  art.style.setProperty('--h', hue(title));
  if (image) {
    const img = new Image();
    img.className = 'cover';
    img.alt = '';
    img.onerror = () => img.remove();
    img.src = image;
    art.append(img);
  }
  art.append(el('div', 'shade'), el('span', `deal-badge ${badgeCls || ''}`, badge));
  const info = el('div', 'wide-info');
  const priceLine = el('div', 'meta price-line');
  if (old) priceLine.append(el('s', null, old));
  if (price) priceLine.append(el('b', null, price));
  if (note) priceLine.append(el('span', null, note));
  info.append(el('div', 'name', title), priceLine);
  const go = el('button', 'play');
  go.append(icon('external', 18));
  go.title = 'Ouvrir la page du magasin';
  art.append(info, go);
  c.append(art);
  c.title = 'Ouvrir la page du magasin';
  c.addEventListener('click', () => window.api.openUrl(url));
  return c;
}

function renderHomeExtras() {
  if (!epicData || !dealsData) { loadHomeExtras(); return; }

  // Epic
  const epicItems = epicData.items || [];
  $('epic-block').hidden = !epicItems.length;
  $('epic-free').replaceChildren(...epicItems.map(e => dealCard({
    image: e.image,
    title: e.title,
    badge: e.now ? 'GRATUIT' : `Dès le ${shortDay(e.start)}`,
    badgeCls: e.now ? 'free' : 'soon',
    old: e.price && e.price !== '0' ? e.price : '',
    price: e.now ? '0 €' : '',
    note: e.now ? `jusqu'au ${shortDay(e.end)}` : 'bientôt gratuit',
    url: e.url
  })));

  // Steam
  const d = dealsData;
  const block = $('deals-block');
  if (d.reason === 'nosteam' || d.reason === 'error') { block.hidden = true; return; }
  block.hidden = false;
  if (d.reason === 'empty') {
    $('deals-sub').textContent = '';
    $('deals').replaceChildren(el('p', 'muted', 'Ta liste de souhaits Steam est vide ou privée. Pour la rendre publique : Réglages → Steam.'));
    return;
  }
  $('deals-sub').textContent = `${d.items.length} promo${d.items.length > 1 ? 's' : ''} sur ${d.total} jeux souhaités`;
  $('deals').replaceChildren(...(d.items.length ? d.items.map(x => dealCard({
    image: x.image,
    title: x.name,
    badge: `-${x.discount} %`,
    badgeCls: 'sale',
    old: x.initial,
    price: x.final,
    url: x.url
  })) : [el('p', 'muted', 'Aucune promo pour l’instant sur ta liste de souhaits.')]));
}

// =====================================================================
// Récap de la semaine
// =====================================================================
function weekStart(offsetWeeks = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offsetWeeks * 7);
  return d;
}

function weekData(daily, start) {
  const perGame = {};
  let total = 0;
  const days = [];
  for (let i = 0; i < 7; i++) {
    const k = dayKeyOf(plusDays(start, i));
    const day = daily[k] || {};
    let dayMs = 0;
    for (const [id, ms] of Object.entries(day)) { perGame[id] = (perGame[id] || 0) + ms; dayMs += ms; }
    total += dayMs;
    days.push(dayMs);
  }
  return { perGame, total, days };
}

async function openRecap(auto = false) {
  const st = await window.api.stats();
  const daily = st.daily || {};
  const start = weekStart(-1);
  const end = plusDays(start, 6);
  const wk = weekData(daily, start);
  const before = weekData(daily, weekStart(-2));
  if (auto && wk.total < 5 * 60000) return; // rien à raconter

  const nameOf = (id) => games.find(g => g.id === id)?.name || 'Jeu supprimé';
  const ranking = Object.entries(wk.perGame).sort((a, b) => b[1] - a[1]);
  const best = ranking[0] && games.find(g => g.id === ranking[0][0]);
  const fmtRange = `${start.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} au ${end.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;

  const modal = el('div', 'modal recap-modal');
  const close = el('button', 'close', '✕');
  close.addEventListener('click', () => { $('recap').hidden = true; });

  const head = el('div', 'recap-head');
  head.append(el('span', 'hero-tag', 'Récap de la semaine'), el('h2', null, `Ta semaine du ${fmtRange}`));

  // Temps total + comparaison
  const totalBox = el('div', 'recap-total');
  totalBox.append(el('strong', null, formatTime(wk.total)), el('span', null, 'de jeu'));
  if (before.total > 0) {
    const diff = Math.round(((wk.total - before.total) / before.total) * 100);
    totalBox.append(el('span', `trend ${diff >= 0 ? 'up' : 'down'}`, `${diff >= 0 ? '▲' : '▼'} ${Math.abs(diff)} % vs la semaine d'avant`));
  }

  // Jours joués
  const daysBox = el('div', 'recap-days');
  const letters = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
  const playedDays = wk.days.filter(ms => ms >= 5 * 60000).length;
  daysBox.append(el('div', 'recap-label', `${playedDays} jour${playedDays > 1 ? 's' : ''} de jeu sur 7`));
  const dots = el('div', 'day-dots');
  wk.days.forEach((ms, i) => {
    const dot = el('div', `day-dot ${ms >= 5 * 60000 ? 'on' : ''}`);
    dot.append(el('span', null, letters[i]));
    dot.title = ms ? formatTime(ms) : 'Pas de jeu';
    dots.append(dot);
  });
  daysBox.append(dots);

  const grid = el('div', 'recap-grid');

  // Jeu de la semaine
  const gotw = el('div', 'recap-card gotw');
  gotw.append(el('div', 'recap-label', '🏆 Jeu de la semaine'));
  if (best) {
    const row = el('div', 'gotw-row');
    const art = makeArt(best);
    const txt = el('div');
    txt.append(el('div', 'name', best.name), el('div', 'meta', `${formatTime(ranking[0][1])} cette semaine`));
    row.append(art, txt);
    gotw.append(row);
  } else {
    gotw.append(el('p', 'muted', 'Aucun jeu cette semaine.'));
  }

  // Top 3
  const top = el('div', 'recap-card');
  top.append(el('div', 'recap-label', 'Ton podium'));
  const max = ranking[0]?.[1] || 1;
  ranking.slice(0, 3).forEach(([id, ms], i) => {
    const r = el('div', 'top-row');
    const h = el('div', 'top-head');
    h.append(el('span', 'top-rank', `${i + 1}`), el('span', 'top-name', nameOf(id)), el('span', 'top-value', formatTime(ms)));
    const track = el('div', 'top-track');
    const bar = el('div', 'top-bar');
    bar.style.width = `${Math.max(3, (ms / max) * 100)}%`;
    track.append(bar);
    r.append(h, track);
    top.append(r);
  });
  if (!ranking.length) top.append(el('p', 'muted', '—'));

  // Trophées de la semaine
  const tro = el('div', 'recap-card');
  tro.append(el('div', 'recap-label', 'Trophées gagnés'));
  const weekEnd = plusDays(start, 7).getTime();
  const won = TROPHIES.filter(t => {
    const at = (st.badges || {})[t.id];
    return at && at >= start.getTime() && at < weekEnd;
  });
  if (won.length) {
    const list = el('div', 'recap-trophies');
    for (const t of won) {
      const item = el('div', `recap-trophy tier-${t.tier}`);
      item.append(el('div', 'medal', t.icon), el('span', null, t.name));
      list.append(item);
    }
    tro.append(list);
  } else {
    tro.append(el('p', 'muted', 'Aucun cette semaine. La prochaine sera la bonne !'));
  }

  grid.append(gotw, top, tro);
  modal.append(close, head, totalBox, daysBox, grid);
  $('recap').replaceChildren(modal);
  $('recap').hidden = false;
  Sound.win();
}

// Affiché tout seul au premier lancement de chaque nouvelle semaine
async function maybeAutoRecap() {
  const st = await window.api.stats();
  const key = dayKeyOf(weekStart(0));
  if ((st.flags || {}).lastRecap === key) return;
  await window.api.setFlag('lastRecap', key);
  setTimeout(() => openRecap(true), 2500);
}

$('open-recap').addEventListener('click', () => openRecap(false));
$('recap').addEventListener('click', (e) => { if (e.target.id === 'recap') $('recap').hidden = true; });

// =====================================================================
// Backlog + durées HowLongToBeat
// =====================================================================
const STATUS = {
  'en-cours': 'En cours',
  'a-faire': 'À faire',
  fini: 'Fini',
  abandonne: 'Abandonné'
};
const STATUS_ORDER = ['en-cours', 'a-faire', 'fini', 'abandonne'];
const GOAL_LABEL = { main: 'Histoire', plus: 'Histoire + extras', full: '100 %' };
let blGoal = store.get('blGoal', 'main');
let hltbRunning = false;
let hltbFailed = false;

const fmtH = (h) => (h >= 10 ? `${Math.round(h)} h` : `${String(Math.round(h * 10) / 10).replace('.', ',')} h`);
function goalHours(g) {
  const h = g.hltb;
  if (!h) return 0;
  return h[blGoal] || h.main || h.plus || h.full || 0;
}
const remainingMs = (g) => Math.max(0, goalHours(g) * 3600000 - (g.playtime || 0));
function progressPct(g) {
  const t = goalHours(g);
  return t ? Math.min(100, Math.round(((g.playtime || 0) / (t * 3600000)) * 100)) : null;
}

async function setGameStatus(g, status) {
  await window.api.setStatus(g.id, status || null);
  if (status === 'fini') { Sound.win(); showToast(`🏁 ${g.name} : fini, bravo !`); } else Sound.click();
  await refresh();
  if (status && g.hltb === undefined) fetchHltb([g]);
}

function statusPicker(g) {
  const wrap = el('div', 'status-pick');
  for (const s of STATUS_ORDER) {
    const b = el('button', `sp sp-${s} ${g.status === s ? 'active' : ''}`, STATUS[s]);
    b.title = g.status === s ? 'Cliquer pour retirer du backlog' : `Marquer comme « ${STATUS[s]} »`;
    b.addEventListener('click', (e) => { e.stopPropagation(); setGameStatus(g, g.status === s ? null : s); });
    wrap.append(b);
  }
  return wrap;
}

function hltbPills(g, withAll = false) {
  const box = el('div', 'hltb');
  if (g.hltb === undefined) {
    box.append(el('span', 'muted small', hltbFailed ? 'HowLongToBeat ne répond pas pour l’instant' : 'Recherche des durées…'));
    return box;
  }
  if (g.hltb === null) {
    box.append(el('span', 'muted small', 'Pas trouvé sur HowLongToBeat'));
    return box;
  }
  for (const k of withAll ? ['main', 'plus', 'full'] : [blGoal]) {
    const v = g.hltb[k];
    const pill = el('span', `hl ${k === blGoal ? 'on' : ''}`);
    pill.append(el('small', null, k === 'main' ? 'Histoire' : k === 'plus' ? '+ Extras' : '100 %'), el('b', null, v ? fmtH(v) : '—'));
    box.append(pill);
  }
  return box;
}

// Va chercher les durées manquantes (par petits paquets, en arrière-plan)
async function fetchHltb(list) {
  const missing = list.filter(g => g.hltb === undefined).slice(0, 25).map(g => ({ id: g.id, name: g.name }));
  if (!missing.length || hltbRunning) return;
  if (hltbFailed && Date.now() - (fetchHltb.lastFail || 0) < 60000) return; // on réessaie au plus une fois par minute
  hltbRunning = true;
  try {
    const res = await window.api.hltbFetch(missing);
    hltbFailed = !!res.failed && !res.done;
    if (hltbFailed) fetchHltb.lastFail = Date.now();
    if (res.done) await refresh();
    else if (hltbFailed && view === 'backlog') renderBacklog();
  } finally {
    hltbRunning = false;
  }
}

function blCard(g) {
  const c = el('div', `bl-card ${g.status || 'none'}`);
  c.draggable = true;
  const art = makeArt(g);
  art.classList.add('bl-art');
  const body = el('div', 'bl-body');
  body.append(el('div', 'name', g.name));

  const pct = progressPct(g);
  let metaText;
  if (g.status === 'fini') metaText = `Fini · ${formatTime(g.playtime)}`;
  else if (pct !== null && g.status) metaText = `${formatTime(g.playtime)} joué · reste ≈ ${fmtH(remainingMs(g) / 3600000)}`;
  else metaText = g.playtime ? `${formatTime(g.playtime)} joué` : 'Jamais lancé';
  body.append(el('div', 'meta', metaText));

  if (pct !== null && (g.status === 'en-cours' || g.status === 'a-faire' || g.status === 'fini')) {
    const bar = el('div', 'tprog');
    const f = el('div');
    f.style.width = `${g.status === 'fini' ? 100 : pct}%`;
    bar.append(f);
    body.append(bar);
  }
  if (g.status) body.append(hltbPills(g));
  c.append(art, body);

  c.addEventListener('click', () => openDetails(g.id));
  c.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', g.id); c.classList.add('dragging'); });
  c.addEventListener('dragend', () => c.classList.remove('dragging'));
  return c;
}

async function renderBacklog() {
  document.querySelectorAll('#bl-goal button').forEach(b => b.classList.toggle('active', b.dataset.goal === blGoal));
  const list = visible();
  const st = await window.api.stats();

  // Rythme : moyenne hebdo sur les 4 dernières semaines
  const daily = st.daily || {};
  let last28 = 0;
  const today = new Date();
  for (let i = 0; i < 28; i++) last28 += Object.values(daily[dayKeyOf(plusDays(today, -i))] || {}).reduce((a, b) => a + b, 0);
  const pace = last28 / 4;

  const todo = list.filter(g => g.status === 'en-cours' || g.status === 'a-faire');
  const remaining = todo.reduce((s, g) => s + remainingMs(g), 0);
  const unknown = todo.filter(g => !goalHours(g)).length;
  const weeks = pace > 0 ? remaining / pace : null;
  $('bl-summary').replaceChildren(
    kpi(String(todo.length), 'jeux à finir'),
    kpi(remaining ? `≈ ${fmtH(remaining / 3600000)}` : '—', `restantes (${GOAL_LABEL[blGoal].toLowerCase()})${unknown ? ` · ${unknown} sans durée` : ''}`),
    kpi(weeks ? `≈ ${Math.max(1, Math.ceil(weeks))} sem.` : '—', pace ? `à ton rythme (${formatTime(pace)} par semaine)` : 'joue un peu pour estimer ton rythme'),
    kpi(String(list.filter(g => g.status === 'fini').length), 'jeux finis')
  );
  $('bl-hltb').hidden = !hltbFailed;
  $('bl-hltb').textContent = 'HowLongToBeat ne répond pas pour l’instant : les durées arriveront à la prochaine tentative.';

  // Colonnes
  const cols = [...STATUS_ORDER.map(s => ({ key: s, title: STATUS[s], items: list.filter(g => g.status === s) })),
    { key: null, title: 'Pas classé', items: list.filter(g => !g.status) }];
  const byLast = (a, b) => (b.lastPlayed - a.lastPlayed) || a.name.localeCompare(b.name);
  cols[0].items.sort(byLast);
  cols[1].items.sort((a, b) => (goalHours(a) ? remainingMs(a) : Infinity) - (goalHours(b) ? remainingMs(b) : Infinity) || a.name.localeCompare(b.name));
  cols[2].items.sort(byLast);
  cols[3].items.sort(byLast);
  cols[4].items.sort(byLast);

  $('bl-board').replaceChildren(...cols.map(col => {
    const box = el('div', `bl-col ${col.key || 'none'}`);
    const head = el('div', 'bl-col-head');
    head.append(el('span', `bl-dot ${col.key || 'none'}`), el('h3', null, col.title), el('span', 'bl-count', String(col.items.length)));
    if (col.key === 'a-faire' && col.items.length > 1) head.append(el('span', 'bl-hint', 'les plus courts d’abord'));
    const zone = el('div', 'bl-zone');
    zone.append(...(col.items.length ? col.items.map(blCard) : [el('p', 'bl-empty', col.key ? 'Glisse des jeux ici' : 'Tous tes jeux sont classés 👌')]));
    zone.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('over'); });
    zone.addEventListener('dragleave', () => box.classList.remove('over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      box.classList.remove('over');
      const g = games.find(x => x.id === e.dataTransfer.getData('text/plain'));
      if (g && g.status !== col.key) setGameStatus(g, col.key);
    });
    box.append(head, zone);
    return box;
  }));

  fetchHltb(list.filter(g => g.status));
}

$('bl-goal').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  blGoal = b.dataset.goal;
  store.set('blGoal', blGoal);
  renderBacklog();
});

// Bloc « Durée de vie » dans la fiche d'un jeu
function lifeBox(g) {
  const box = el('div', 'life');
  const head = el('div', 'life-head');
  head.append(el('span', 'life-title', 'Durée de vie'));
  if (g.hltb && g.hltb.hltbId) {
    const link = el('button', 'linklike small', 'Voir sur HowLongToBeat');
    link.addEventListener('click', () => window.api.openUrl(`https://howlongtobeat.com/game/${g.hltb.hltbId}`));
    head.append(link);
  } else if (g.hltb === null) {
    const retry = el('button', 'linklike small', 'Rechercher à nouveau');
    retry.addEventListener('click', async () => { await window.api.hltbRetry(g.id); await refresh(); fetchHltb([games.find(x => x.id === g.id)].filter(Boolean)); });
    head.append(retry);
  }
  box.append(head, hltbPills(g, true));
  const pct = progressPct(g);
  if (pct !== null) {
    const bar = el('div', 'tprog');
    const f = el('div');
    f.style.width = `${g.status === 'fini' ? 100 : pct}%`;
    bar.append(f);
    box.append(bar, el('div', 'meta', g.status === 'fini' ? 'Fini 🏁' : `${pct} % de l’objectif « ${GOAL_LABEL[blGoal]} » · reste ≈ ${fmtH(remainingMs(g) / 3600000)}`));
  }
  box.append(statusPicker(g));
  if (g.hltb === undefined) fetchHltb([g]);
  return box;
}

// =====================================================================
// Stats de jeux dans la fiche (WoT, Steam, Valorant, CoD)
// =====================================================================
const gameStatsCache = new Map();
const nf = (n, d = 0) => Number(n).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const WN8_BANDS = [[0, 'Débutant', '#ef4444'], [750, 'Moyen', '#f59e0b'], [1150, 'Correct', '#eab308'], [1600, 'Bon joueur', '#4ade80'], [2450, 'Très bon', '#22d3ee'], [2900, 'Excellent', '#a78bfa'], [3400, 'Légende', '#f472b6']];
const wn8Band = (v) => [...WN8_BANDS].reverse().find(b => v >= b[0]) || WN8_BANDS[0];

function tile(value, label, cls = '') {
  const t = el('div', 'stat');
  t.append(el('strong', cls, value), el('span', null, label));
  return t;
}

function statsBox(g) {
  if (!g.statsKind) return null;
  const box = el('div', 'gstats');
  box.append(el('p', 'muted small', 'Chargement des stats…'));
  loadGameStats(g, box);
  return box;
}

async function loadGameStats(g, box, force = false) {
  let res = force ? null : gameStatsCache.get(g.id);
  if (!res) {
    if (force) box.replaceChildren(el('p', 'muted small', 'Actualisation…'));
    res = await window.api.gameStats(g.id, force);
    if (res && !res.error) gameStatsCache.set(g.id, res);
  }
  if (!res) { box.remove(); return; }
  box.replaceChildren(...renderGameStats(g, res, box));
}

function gsHead(title, g, box, extra) {
  const head = el('div', 'gs-head');
  const left = el('div');
  left.append(el('span', 'life-title', title));
  if (extra) left.append(extra);
  const refresh = el('button', 'icon-btn gs-refresh');
  refresh.append(icon('refresh', 16));
  refresh.title = 'Actualiser';
  refresh.addEventListener('click', () => loadGameStats(g, box, true));
  head.append(left, refresh);
  return head;
}

function openSettingsAt(cat) {
  $('open-settings').click();
  setTimeout(() => showSetPage(cat), 60);
}

function renderGameStats(g, r, box) {
  const titles = { wot: 'Tes stats World of Tanks', steam: r.statsTitle ? `Tes stats ${r.statsTitle}` : 'Tes succès Steam', valorant: 'Tes stats Valorant', cod: 'Tes stats Call of Duty' };
  const title = titles[r.kind];

  if (r.kind === 'cod') {
    const p = el('p', 'muted small', 'Activision ne permet pas aux applis de lire tes stats. Tu peux les voir sur COD Tracker (profil à mettre en public sur callofduty.com).');
    const b = btn('ghost', 'external', 'Voir mes stats sur COD Tracker', () => window.api.openUrl(r.url));
    return [gsHead(title, g, box), p, b];
  }
  if (r.setup) {
    const what = { wot: 'ton pseudo et ton ID d’application Wargaming', steam: 'ta clé API Steam', valorant: 'ton Riot ID et ta clé HenrikDev' }[r.kind];
    const p = el('p', 'muted small', `Pour voir tes stats ici, ajoute ${what} (gratuit, 2 minutes).`);
    return [gsHead(title, g, box), p, btn('ghost', 'user', 'Configurer', () => openSettingsAt('comptes-jeu'))];
  }
  if (r.error) {
    const p = el('p', 'muted small', r.error);
    return [gsHead(title, g, box), p, btn('ghost', 'user', 'Vérifier les réglages', () => openSettingsAt('comptes-jeu'))];
  }

  if (r.kind === 'wot') {
    const band = wn8Band(r.wn8 || 0);
    const who = el('h2', 'gs-name', r.nickname);
    who.append(el('span', 'gs-server', r.region.toUpperCase()));
    const sub = el('div', 'meta', `Compte créé en ${new Date(r.createdAt).getFullYear()} · dernière bataille ${ago(r.lastBattle).toLowerCase()}`);
    const top = el('div', 'gs-top');
    const id = el('div');
    id.append(who, sub);
    top.append(id);
    if (r.wn8 !== null) {
      const rating = el('div', 'gs-rating');
      const v = el('b', null, nf(r.wn8));
      v.style.color = band[2];
      const tag = el('span', 'gs-band', band[1]);
      tag.style.color = band[2];
      tag.style.background = `color-mix(in srgb, ${band[2]} 16%, transparent)`;
      rating.append(el('small', null, 'WN8'), v, tag);
      top.append(rating);
    }
    const tiles = el('div', 'gs-tiles six');
    tiles.append(
      tile(nf(r.battles), 'batailles'),
      tile(`${nf(r.winRate, 1)} %`, 'de victoires', r.winRate >= 50 ? 'ok' : 'meh'),
      tile(nf(r.avgDamage), 'dégâts moyens'),
      tile(nf(r.avgFrags, 2), 'chars détruits / bataille'),
      tile(`${nf(r.accuracy)} %`, 'de précision'),
      tile(`${nf(r.survival)} %`, 'de survie')
    );

    const cols = el('div', 'gs-cols');
    const tanks = el('div', 'gs-panel');
    tanks.append(el('div', 'recap-label', 'Tes chars les plus joués'));
    for (const t of r.tanks) {
      const row = el('div', 'tank-row');
      const ic = el('div', 'tank-ic');
      if (t.icon) { const im = new Image(); im.src = t.icon; im.alt = ''; ic.append(im); }
      const main = el('div', 'tank-main');
      const topl = el('div', 'tank-top');
      topl.append(el('b', null, `${t.tier ? `${['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'][t.tier]} · ` : ''}${t.name}`), el('span', null, `${nf(t.battles)} batailles`));
      const bar = el('div', 'tank-bar');
      const fill = el('div', t.winRate >= 50 ? 'ok' : 'meh');
      fill.style.width = `${Math.max(4, Math.min(100, (t.winRate - 35) * 3.3))}%`;
      bar.append(fill);
      main.append(topl, bar);
      const side = el('div', 'tank-side');
      side.append(el('b', t.winRate >= 50 ? 'ok' : 'meh', `${nf(t.winRate, 1)} %`), el('span', null, `${nf(t.avgDamage)} dmg`));
      row.append(ic, main, side);
      tanks.append(row);
    }

    const week = el('div', 'gs-panel');
    week.append(el('div', 'recap-label', 'Tes 7 derniers jours'));
    const known = r.week.filter(Boolean);
    if (!known.length) {
      week.append(el('p', 'muted small', 'Pulse note tes stats chaque jour : ce graphique se remplira au fil de tes parties.'));
    } else {
      const max = Math.max(1, ...known.map(x => x.b));
      const bars = el('div', 'wot-week');
      const letters = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
      r.week.forEach((x, i) => {
        const d = new Date(); d.setDate(d.getDate() - (6 - i));
        const col = el('div', 'wk');
        const b = el('div', 'wk-bar');
        b.style.height = `${x && x.b ? Math.max(8, (x.b / max) * 100) : 3}%`;
        if (!x) b.classList.add('unknown');
        b.title = x ? `${x.b} batailles` : 'Pas encore de données';
        col.append(b, el('span', null, letters[d.getDay()]));
        bars.append(col);
      });
      const tb = known.reduce((s, x) => s + x.b, 0);
      const tw = known.reduce((s, x) => s + x.w, 0);
      const td = known.reduce((s, x) => s + x.d, 0);
      const sum = el('div', 'wot-week-sum');
      sum.textContent = tb ? `${tb} batailles · ${nf((tw / tb) * 100, 1)} % de victoires · ${nf(td / tb)} dégâts moyens` : 'Aucune bataille ces derniers jours.';
      week.append(bars, sum);
      if (tb >= 5) {
        const diff = (tw / tb) * 100 - r.winRate;
        week.append(el('div', `wot-trend ${diff >= 0 ? 'ok' : 'meh'}`, `${diff >= 0 ? '▲ +' : '▼ '}${nf(diff, 1)} % de victoires par rapport à ta moyenne`));
      }
    }
    cols.append(tanks, week);
    const link = el('button', 'linklike small', 'Voir le détail sur Tomato.gg');
    link.addEventListener('click', () => window.api.openUrl(r.profileUrl));
    return [gsHead(title, g, box), top, tiles, cols, link];
  }

  if (r.kind === 'steam') {
    const parts = [gsHead(title, g, box)];
    if (r.tiles && r.tiles.length) {
      const tiles = el('div', 'gs-tiles');
      for (const [label, value] of r.tiles) tiles.append(tile(value, label));
      parts.push(tiles);
    }
    const a = r.achievements;
    if (a && a.total) {
      const pa = el('div', 'gs-panel');
      const pct = Math.round((a.unlocked / a.total) * 100);
      const head = el('div', 'ach-head');
      head.append(el('div', 'recap-label', 'Succès'), el('b', null, `${a.unlocked} / ${a.total} · ${pct} %`));
      const bar = el('div', 'tprog');
      const f = el('div');
      f.style.width = `${pct}%`;
      bar.append(f);
      pa.append(head, bar);
      if (a.recent.length) {
        const list = el('div', 'ach-list');
        for (const x of a.recent) {
          const it = el('div', 'ach');
          if (x.icon) { const im = new Image(); im.src = x.icon; im.alt = ''; it.append(im); }
          const t = el('div');
          t.append(el('b', null, x.name), el('span', null, x.at ? ago(x.at) : ''));
          it.append(t);
          it.title = x.desc;
          list.append(it);
        }
        pa.append(el('div', 'recap-label sub', 'Derniers débloqués'), list);
      }
      if (a.rarest) pa.append(el('p', 'small rare', `💎 Ton succès le plus rare : ${a.rarest.name} (${nf(a.rarest.rarity, 1)} % des joueurs l’ont)`));
      if (a.next.length) {
        pa.append(el('div', 'recap-label sub', 'Les plus faciles à débloquer ensuite'));
        for (const x of a.next) pa.append(el('div', 'ach-next', `${x.name} · ${nf(x.rarity, 1)} % des joueurs`));
      }
      parts.push(pa);
    } else if (!r.tiles || !r.tiles.length) {
      parts.push(el('p', 'muted small', 'Ce jeu n’a pas de succès ni de stats publiques sur Steam.'));
    }
    return parts;
  }

  if (r.kind === 'valorant') {
    const top = el('div', 'gs-top');
    const id = el('div', 'val-id');
    if (r.rankIcon) { const im = new Image(); im.src = r.rankIcon; im.alt = ''; im.className = 'val-rank'; id.append(im); }
    const txt = el('div');
    txt.append(el('h2', 'gs-name', r.rank), el('div', 'meta', `${r.rr !== null ? `${r.rr} RR · ` : ''}${r.riotId}${r.level ? ` · niveau ${r.level}` : ''}${r.peak ? ` · meilleur rang : ${r.peak}` : ''}`));
    id.append(txt);
    top.append(id);
    const tiles = el('div', 'gs-tiles');
    if (r.winRate !== null) tiles.append(tile(`${nf(r.winRate)} %`, `de victoires (${r.matches} derniers matchs)`, r.winRate >= 50 ? 'ok' : 'meh'));
    if (r.kd !== null) tiles.append(tile(nf(r.kd, 2), 'K/D', r.kd >= 1 ? 'ok' : 'meh'));
    if (r.kda) tiles.append(tile(r.kda, 'K / D / A par match'));
    if (r.hsPct !== null) tiles.append(tile(`${nf(r.hsPct)} %`, 'de headshots'));
    const agents = el('div', 'gs-panel');
    agents.append(el('div', 'recap-label', 'Tes agents (matchs compétitifs récents)'));
    const al = el('div', 'agents');
    for (const a of r.agents) {
      const it = el('div', 'agent');
      if (a.icon) { const im = new Image(); im.src = a.icon; im.alt = ''; it.append(im); }
      it.append(el('b', null, a.name), el('span', null, `${a.games} match${a.games > 1 ? 's' : ''}`));
      al.append(it);
    }
    agents.append(r.agents.length ? al : el('p', 'muted small', 'Pas de match compétitif récent.'));
    const link = el('button', 'linklike small', 'Voir le détail sur Tracker.gg');
    link.addEventListener('click', () => window.api.openUrl(r.trackerUrl));
    return [gsHead(title, g, box), top, tiles, agents, link, el('p', 'muted small', 'Stats fournies par HenrikDev (service non officiel).')];
  }
  return [];
}

// =====================================================================
// Carte de profil à partager
// =====================================================================
let cardFormat = 'wide';
let cardPeriod = 'month';
let cardTimer = null;
const capFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);

async function cardPayload() {
  const st = await window.api.stats();
  const daily = st.daily || {};
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  let start;
  let end = today;
  let period;
  if (cardPeriod === 'last') {
    start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    end = new Date(today.getFullYear(), today.getMonth(), 0);
    period = capFirst(start.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }));
  } else if (cardPeriod === 'week') {
    start = plusDays(today, -6);
    period = '7 derniers jours';
  } else {
    start = new Date(today.getFullYear(), today.getMonth(), 1);
    period = capFirst(today.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }));
  }

  const perGame = {};
  let totalMs = 0;
  let daysPlayed = 0;
  let run = 0;
  let bestStreak = 0;
  for (let d = new Date(start); d <= end; d = plusDays(d, 1)) {
    const day = daily[dayKeyOf(d)] || {};
    let ms = 0;
    for (const [id, v] of Object.entries(day)) { perGame[id] = (perGame[id] || 0) + v; ms += v; }
    totalMs += ms;
    if (ms >= 5 * 60000) { daysPlayed++; run++; bestStreak = Math.max(bestStreak, run); } else run = 0;
  }

  const ranking = Object.entries(perGame).sort((a, b) => b[1] - a[1]);
  const top = ranking.slice(0, 3).map(([id, ms]) => {
    const g = games.find(x => x.id === id) || { name: 'Jeu supprimé' };
    return { name: g.name, ms, cover: g.cover || null, coverFallback: g.coverFallback || null, hero: g.hero || null };
  });

  const css = getComputedStyle(document.documentElement);
  const bySource = {};
  for (const [id, ms] of ranking) {
    const g = games.find(x => x.id === id);
    if (g) bySource[g.source] = (bySource[g.source] || 0) + ms;
  }
  const split = Object.entries(bySource).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([src, ms]) => ({
    label: SOURCE_LABEL[src] || src,
    pct: totalMs ? (ms / totalMs) * 100 : 0,
    color: css.getPropertyValue(`--${src}`).trim() || '#8b90a3'
  }));

  const trophies = trophyProgress(games, st).filter(t => t.unlocked).length;
  return {
    format: cardFormat,
    name: settings.cardName || 'Joueur',
    avatar: settings.cardAvatar || null,
    subtitle: `${visible().length} jeux installés`,
    period,
    totalMs,
    daysPlayed,
    bestStreak,
    trophies,
    top,
    split,
    bg: top[0] ? (top[0].hero || top[0].cover) : null
  };
}

async function renderCardPreview() {
  const box = $('card-preview');
  box.classList.add('loading');
  try {
    const dataUrl = await window.api.renderCard(await cardPayload());
    const img = new Image();
    img.src = dataUrl;
    img.alt = 'Aperçu de ta carte';
    box.replaceChildren(img);
    box.classList.toggle('tall', cardFormat === 'tall');
  } catch {
    box.replaceChildren(el('p', 'muted', 'Impossible de créer la carte.'));
  } finally {
    box.classList.remove('loading');
  }
}
const queueCard = () => { clearTimeout(cardTimer); cardTimer = setTimeout(renderCardPreview, 250); };

$('open-card').addEventListener('click', () => {
  $('card-name').value = settings.cardName || '';
  $('card-avatar-reset').hidden = !settings.cardAvatar;
  $('cardm').hidden = false;
  Sound.open();
  renderCardPreview();
});
$('card-format').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-format]');
  if (!b) return;
  cardFormat = b.dataset.format;
  segActive('card-format', 'format', cardFormat);
  queueCard();
});
$('card-period').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-period]');
  if (!b) return;
  cardPeriod = b.dataset.period;
  segActive('card-period', 'period', cardPeriod);
  queueCard();
});
$('card-name').addEventListener('input', (e) => { settings.cardName = e.target.value.trim(); queueCard(); });
$('card-name').addEventListener('change', (e) => saveSetting('cardName', e.target.value.trim()));
$('card-avatar').addEventListener('click', async () => {
  const url = await window.api.pickImage();
  if (!url) return;
  await saveSetting('cardAvatar', url);
  $('card-avatar-reset').hidden = false;
  queueCard();
});
$('card-avatar-reset').addEventListener('click', async () => {
  await saveSetting('cardAvatar', '');
  $('card-avatar-reset').hidden = true;
  queueCard();
});
$('card-copy').addEventListener('click', async () => {
  if (await window.api.copyCard()) { Sound.win(); showToast('Carte copiée ! Colle-la avec Ctrl+V dans Discord.'); }
});
$('card-save').addEventListener('click', async () => {
  const month = new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }).replace(/\s+/g, '-');
  const saved = await window.api.saveCard(`Pulse-${month}.png`);
  if (saved) showToast('Carte enregistrée');
});

// =====================================================================
// Mises à jour automatiques
// =====================================================================
function showUpdate(s) {
  const pill = $('update-pill');
  pill.classList.remove('ready');
  const text = $('update-text');
  if (s.state === 'downloading') {
    pill.hidden = false;
    const bar = el('span', 'bar');
    const fill = el('div');
    fill.style.width = `${s.percent || 0}%`;
    bar.append(fill);
    pill.replaceChildren(document.createTextNode(`Mise à jour ${s.version || ''}`), bar);
    pill.title = 'Téléchargement de la nouvelle version…';
    text.textContent = `Téléchargement de la version ${s.version || ''}… ${s.percent || 0} %`;
  } else if (s.state === 'ready') {
    pill.hidden = false;
    pill.classList.add('ready');
    pill.replaceChildren(icon('refresh', 15), document.createTextNode(`Redémarrer pour passer en v${s.version}`));
    pill.title = 'Installer la mise à jour maintenant';
    text.textContent = `La version ${s.version} est prête.`;
  } else {
    pill.hidden = true;
    text.textContent = s.state === 'uptodate' ? 'Tu as la dernière version 👍'
      : s.state === 'checking' ? 'Recherche de mises à jour…'
      : s.state === 'error' ? 'Impossible de vérifier (pas d’internet ?)'
      : s.state === 'disabled' ? 'Mises à jour automatiques actives seulement dans la version installée.'
      : 'Pulse se met à jour tout seul.';
  }
}

window.api.onUpdate((s) => {
  const wasReady = $('update-pill').classList.contains('ready');
  showUpdate(s);
  if (s.state === 'ready' && !wasReady) { Sound.win(); showToast(`Pulse v${s.version} est prête : clique en haut pour redémarrer`); }
});
window.api.getUpdate().then(s => showUpdate(s.enabled ? s : { state: 'disabled' }));
$('update-pill').addEventListener('click', () => {
  if ($('update-pill').classList.contains('ready')) window.api.installUpdate();
});
$('update-check').addEventListener('click', async () => {
  showUpdate({ state: 'checking' });
  const s = await window.api.checkUpdate();
  showUpdate(s);
});

// =====================================================================
// Démarrage
// =====================================================================
$('sort').value = store.get('sort', 'recent');
$('size').value = store.get('size', '175');
applySize();
window.api.onChanged(() => refresh());

$('hero').append(el('div', 'loading', 'Recherche de tes jeux…'));
(async () => {
  settings = await window.api.getSettings();
  applyAppearance();
  await refresh();
  maybeAutoRecap();
})();
