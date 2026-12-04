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
  rockstar: 'Rockstar', battlenet: 'Battle.net', riot: 'Riot Games', gog: 'GOG', manual: 'Mes jeux'
};
const PLATFORMS = ['steam', 'epic', 'xbox', 'ubisoft', 'ea', 'rockstar', 'battlenet', 'riot', 'gog'];
const FILTER_TITLE = { all: 'Bibliothèque', fav: 'Favoris', hidden: 'Jeux masqués', ...SOURCE_LABEL };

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
      await window.api.findCovers(missing);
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
  let list = filter === 'hidden' ? games.filter(g => g.hidden) : visible();
  list = list.filter(g => g.name.toLowerCase().includes(q));
  if (filter === 'fav') list = list.filter(g => g.favorite);
  else if (!['all', 'hidden'].includes(filter)) list = list.filter(g => g.source === filter);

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
    action('image', 'Jaquette', 'Choisir une image', async () => { await window.api.setCover(g.id); refresh(); }),
    action('pencil', 'Renommer', 'Changer le nom affiché', () => startRename(g, title))
  );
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

  info.append(el('span', `badge static ${g.source}`, SOURCE_LABEL[g.source]), title, facts, actions);
  body.append(art, info);

  // ----- Actus
  const news = el('div', 'news');
  news.append(el('h2', null, 'Actus et mises à jour'));
  const newsList = el('div', 'news-list');
  news.append(newsList);
  fillNews(g, newsList);

  modal.append(banner, body, news);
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
  for (const name of ['home', 'library', 'stats', 'trophies']) $(`view-${name}`).hidden = view !== name;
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
  await refresh(true);
  showToast(`${visible().length} jeux trouvés`);
}
$('rescan').addEventListener('click', rescan);

$('add').addEventListener('click', async () => {
  const id = await window.api.add();
  if (id) {
    showToast('Jeu ajouté !');
    coversSearched = false;
    await refresh();
    openDetails(id);
  }
});

window.addEventListener('resize', () => { if (view === 'stats') renderStats(); });

// =====================================================================
// Apparence : thème, fond animé, sons
// =====================================================================
function applyAppearance() {
  const root = document.documentElement;
  if (!settings.theme || settings.theme === 'neon') root.removeAttribute('data-theme');
  else root.dataset.theme = settings.theme;
  root.style.setProperty('--c1', settings.customPrimary || '#22d3ee');
  root.style.setProperty('--c2', settings.customSecondary || '#8b5cf6');

  // Barre de titre Windows aux couleurs du thème
  const css = getComputedStyle(root);
  window.api.setTitleBar(css.getPropertyValue('--bg').trim(), css.getPropertyValue('--text').trim());

  document.body.classList.toggle('has-bg', settings.animatedBg !== false);
  if (settings.animatedBg === false) document.querySelectorAll('.bg-layer').forEach(l => l.classList.remove('on'));
  Sound.configure(settings.sounds !== false, settings.volume ?? 0.5);
}

// Fond : deux calques qui se relaient pour un fondu enchaîné
let bgCurrent = null;
let bgLayer = 0;
let bgTimer = null;

function setBackground(g) {
  if (settings.animatedBg === false || !g) return;
  const url = g.hero || g.cover;
  if (!url || url === bgCurrent) return;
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

function queueBackground(g) {
  clearTimeout(bgTimer);
  bgTimer = setTimeout(() => setBackground(g), 220);
}

// Sons au survol et au clic
let hoverEl = null;
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest('.card, #nav button, .chip, .news-item, .trophy');
  if (t && t !== hoverEl) Sound.hover();
  hoverEl = t;
});
document.addEventListener('mousedown', (e) => {
  if (e.target.closest('button:not(.play):not(.wheel-hub)')) Sound.click();
});

// =====================================================================
// Paramètres
// =====================================================================
async function saveSetting(key, value) {
  settings[key] = value;
  await window.api.setSetting(key, value);
}

function syncSettingsUI() {
  document.querySelectorAll('#theme-chips .chip').forEach(c => c.classList.toggle('active', c.dataset.theme === (settings.theme || 'neon')));
  $('custom-colors').hidden = settings.theme !== 'perso';
  $('set-c1').value = settings.customPrimary || '#22d3ee';
  $('set-c2').value = settings.customSecondary || '#8b5cf6';
  $('set-bg').checked = settings.animatedBg !== false;
  $('set-sounds').checked = settings.sounds !== false;
  $('set-volume').value = settings.volume ?? 0.5;
  $('set-discord').checked = !!settings.discord;
  $('set-discord-id').value = settings.discordClientId || '';
  $('set-minimize').checked = !!settings.minimizeOnLaunch;
  $('set-login').checked = !!settings.openAtLogin;
  $('version').textContent = `Pulse Launcher v${settings.version}`;
}

const DISCORD_STATUS = {
  off: ['Désactivé', ''],
  connecting: ['Connexion…', ''],
  connected: ['Connecté', 'ok'],
  absent: ['Discord fermé', ''],
  refused: ['ID refusé', '']
};
let discordPoll = null;
async function updateDiscordStatus() {
  const pill = $('discord-status');
  const status = settings.discord ? await window.api.discordStatus() : 'off';
  const [text, cls] = DISCORD_STATUS[status] || DISCORD_STATUS.off;
  pill.textContent = text;
  pill.className = `status-pill ${cls}`;
}

$('open-settings').addEventListener('click', async () => {
  settings = await window.api.getSettings();
  syncSettingsUI();
  updateDiscordStatus();
  clearInterval(discordPoll);
  discordPoll = setInterval(() => { if ($('settings').hidden) clearInterval(discordPoll); else updateDiscordStatus(); }, 2000);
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
$('set-c1').addEventListener('input', (e) => { settings.customPrimary = e.target.value; applyAppearance(); });
$('set-c2').addEventListener('input', (e) => { settings.customSecondary = e.target.value; applyAppearance(); });
$('set-c1').addEventListener('change', (e) => saveSetting('customPrimary', e.target.value));
$('set-c2').addEventListener('change', (e) => saveSetting('customSecondary', e.target.value));

$('set-bg').addEventListener('change', async (e) => {
  await saveSetting('animatedBg', e.target.checked);
  bgCurrent = null;
  applyAppearance();
  if (e.target.checked) renderAll();
});
$('set-sounds').addEventListener('change', async (e) => { await saveSetting('sounds', e.target.checked); applyAppearance(); Sound.click(); });
$('set-volume').addEventListener('input', (e) => { settings.volume = Number(e.target.value); applyAppearance(); });
$('set-volume').addEventListener('change', (e) => { saveSetting('volume', Number(e.target.value)); Sound.win(); });

$('set-discord').addEventListener('change', async (e) => {
  if (e.target.checked && !/^\d{15,22}$/.test($('set-discord-id').value.trim())) {
    showToast("Colle d'abord ton ID d'application Discord (voir les étapes juste en dessous).");
  }
  await saveSetting('discord', e.target.checked);
  updateDiscordStatus();
});
$('set-discord-id').addEventListener('change', async (e) => {
  await saveSetting('discordClientId', e.target.value.trim());
  updateDiscordStatus();
});
document.querySelectorAll('[data-url]').forEach(b => b.addEventListener('click', () => window.api.openUrl(b.dataset.url)));

$('set-minimize').addEventListener('change', (e) => saveSetting('minimizeOnLaunch', e.target.checked));
$('set-login').addEventListener('change', (e) => saveSetting('openAtLogin', e.target.checked));
$('set-rescan').addEventListener('click', () => { $('settings').hidden = true; rescan(); });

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
for (const id of ['details', 'settings', 'wheel']) {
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
  }
  if (e.ctrlKey && ['f', 'k'].includes(e.key.toLowerCase())) {
    e.preventDefault();
    $('search').focus();
    $('search').select();
  }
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
  refresh();
})();
