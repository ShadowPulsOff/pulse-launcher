// Mode manette (style "Big Picture") : plein écran, navigation à la manette ou au clavier.
const BP = (() => {
  let open = false;
  let rows = [];
  let r = 0;
  let c = 0;
  let raf = null;
  let clockTimer = null;
  const prev = {};       // état précédent des boutons (pour ne réagir qu'à l'appui)
  const held = {};       // répétition quand on garde une direction appuyée

  const bp = document.getElementById('bp');
  const rowsBox = document.getElementById('bp-rows');

  function buildRows() {
    const list = games.filter(g => !g.hidden);
    const recent = [...list].filter(g => g.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 12);
    const favs = list.filter(g => g.favorite).sort((a, b) => a.name.localeCompare(b.name));
    const all = [...list].sort((a, b) => a.name.localeCompare(b.name));
    rows = [
      { title: 'Récents', items: recent },
      { title: 'Favoris', items: favs },
      { title: 'Tous les jeux', items: all }
    ].filter(x => x.items.length);
  }

  function tile(g) {
    const t = el('div', 'bp-tile');
    t.append(makeArt(g));
    t.append(el('div', 'bp-name', g.name));
    return t;
  }

  function render() {
    rowsBox.replaceChildren(...rows.map((row, ri) => {
      const box = el('div', 'bp-row');
      box.append(el('h2', null, row.title));
      const track = el('div', 'bp-track');
      row.items.forEach((g, ci) => {
        const t = tile(g);
        t.addEventListener('click', () => { r = ri; c = ci; focus(); });
        t.addEventListener('dblclick', () => play());
        track.append(t);
      });
      box.append(track);
      return box;
    }));
    focus();
  }

  function current() { return rows[r] && rows[r].items[c]; }

  function focus() {
    if (!rows.length) return;
    r = Math.max(0, Math.min(r, rows.length - 1));
    c = Math.max(0, Math.min(c, rows[r].items.length - 1));

    rowsBox.querySelectorAll('.bp-tile.focus').forEach(x => x.classList.remove('focus'));
    const rowEls = rowsBox.querySelectorAll('.bp-row');
    rowEls.forEach((x, i) => { x.classList.toggle('active', i === r); x.classList.toggle('past', i < r); });
    const rowEl = rowEls[r];
    const tiles = rowEl.querySelectorAll('.bp-tile');
    const t = tiles[c];
    t.classList.add('focus');

    // Fait défiler la rangée pour garder la vignette visible
    const track = rowEl.querySelector('.bp-track');
    const target = Math.max(0, t.offsetLeft - 60);
    track.style.transform = `translateX(${-target}px)`;
    // Rangée active en haut de la zone
    rowsBox.style.transform = `translateY(${-rowEl.offsetTop}px)`;

    const g = current();
    document.getElementById('bp-title').textContent = g.name;
    document.getElementById('bp-tag').textContent = SOURCE_LABEL[g.source];
    const bits = [];
    if (g.playtime) bits.push(`${formatTime(g.playtime)} de jeu`);
    bits.push(g.lastPlayed ? `Dernière session : ${ago(g.lastPlayed).toLowerCase()}` : 'Jamais lancé');
    if (g.favorite) bits.push('★ Favori');
    document.getElementById('bp-meta').textContent = bits.join('  ·  ');
    const bg = bp.querySelector('.bp-bg');
    bg.style.backgroundImage = [g.hero, g.cover].filter(Boolean).map(cssUrl).concat(fallbackGradient(g.name)).join(', ');
  }

  function move(dr, dc) {
    if (!rows.length) return;
    const oldR = r;
    const oldC = c;
    if (dr) { r = Math.max(0, Math.min(rows.length - 1, r + dr)); c = Math.min(c, rows[r].items.length - 1); }
    if (dc) c = Math.max(0, Math.min(rows[r].items.length - 1, c + dc));
    if (r !== oldR || c !== oldC) { Sound.tick(); focus(); }
  }

  function play() {
    const g = current();
    if (!g) return;
    Sound.click();
    launch(g);
  }

  async function toggleFav() {
    const g = current();
    if (!g) return;
    await window.api.toggleFavorite(g.id);
    g.favorite = !g.favorite;
    Sound.click();
    focus();
    refresh();
  }

  // ---------- Manette ----------
  function pressed(name, isDown) {
    const was = prev[name];
    prev[name] = isDown;
    return isDown && !was;
  }

  function repeat(name, isDown) {
    const now = performance.now();
    if (!isDown) { delete held[name]; return false; }
    if (!held[name]) { held[name] = now + 380; return true; }      // premier appui
    if (now >= held[name]) { held[name] = now + 110; return true; } // répétition
    return false;
  }

  function poll() {
    if (!open) return;
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    for (const p of pads) {
      const b = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
      const ax = p.axes[0] || 0;
      const ay = p.axes[1] || 0;
      if (repeat('left', b(14) || ax < -0.5)) move(0, -1);
      if (repeat('right', b(15) || ax > 0.5)) move(0, 1);
      if (repeat('up', b(12) || ay < -0.5)) move(-1, 0);
      if (repeat('down', b(13) || ay > 0.5)) move(1, 0);
      if (pressed('a', b(0))) play();
      if (pressed('y', b(3))) toggleFav();
      if (pressed('b', b(1)) || pressed('start', b(9))) { close(); return; }
    }
    raf = requestAnimationFrame(poll);
  }

  // ---------- Clavier ----------
  function onKey(e) {
    if (!open) return;
    const k = e.key;
    const handled = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape', 'y', 'Y', 'f', 'F'].includes(k);
    if (!handled) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (k === 'ArrowLeft') move(0, -1);
    if (k === 'ArrowRight') move(0, 1);
    if (k === 'ArrowUp') move(-1, 0);
    if (k === 'ArrowDown') move(1, 0);
    if (k === 'Enter') play();
    if (k === 'y' || k === 'Y' || k === 'f' || k === 'F') toggleFav();
    if (k === 'Escape') close();
  }

  function tickClock() {
    document.getElementById('bp-clock').textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  function show() {
    if (open) return;
    buildRows();
    if (!rows.length) { showToast('Aucun jeu à afficher en mode manette.'); return; }
    open = true;
    r = 0;
    c = 0;
    bp.hidden = false;
    window.api.setFullscreen(true);
    render();
    tickClock();
    clockTimer = setInterval(tickClock, 10000);
    Object.keys(prev).forEach(k => { prev[k] = true; }); // ignore le bouton déjà appuyé
    raf = requestAnimationFrame(poll);
    Sound.open();
  }

  function close() {
    if (!open) return;
    open = false;
    bp.hidden = true;
    cancelAnimationFrame(raf);
    clearInterval(clockTimer);
    window.api.setFullscreen(false);
    Sound.click();
  }

  document.addEventListener('keydown', onKey, true);
  document.getElementById('open-bp').addEventListener('click', show);
  window.api.onBigPicture(show);
  window.addEventListener('resize', () => { if (open) focus(); });

  return { show, close, isOpen: () => open };
})();
