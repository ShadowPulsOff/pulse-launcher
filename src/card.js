// Construit la carte de profil à partir des données passées dans l'adresse,
// puis prévient Pulse ("ready") quand toutes les images sont chargées.
(function () {
  const d = JSON.parse(decodeURIComponent(location.hash.slice(1)));
  const card = document.getElementById('card');
  card.className = `card ${d.format === 'tall' ? 'tall' : 'wide'}`;
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const url = (u) => `url("${String(u).replace(/"/g, '%22')}")`;

  const hours = Math.floor(d.totalMs / 3600000);
  const mins = Math.round((d.totalMs % 3600000) / 60000);
  const big = hours ? `${hours}<em> h</em>${mins ? String(mins).padStart(2, '0') : ''}` : `${mins}<em> min</em>`;

  // Podium : 2e, 1er, 3e
  const order = [d.top[1], d.top[0], d.top[2]].filter(Boolean);
  const podium = order.map(g => {
    const rank = d.top.indexOf(g) + 1;
    const h = Math.floor(g.ms / 3600000);
    const m = Math.round((g.ms % 3600000) / 60000);
    const art = g.cover ? `data-img="${esc(g.cover)}"` : '';
    return `<div class="g ${rank === 1 ? 'first' : ''}">
      <div class="art ${g.cover ? '' : 'noimg'}" ${art} data-fallback="${esc(g.coverFallback || '')}">${g.cover ? '' : esc(g.name.slice(0, 2).toUpperCase())}<span class="rank">${rank}</span></div>
      <b>${esc(g.name)}</b><span>${h ? `${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}` : `${m} min`}</span></div>`;
  }).join('');

  const split = d.split.map(s => `<div data-w="${s.pct}" data-color="${esc(s.color)}"></div>`).join('');
  const legend = d.split.map(s => `<span><i data-color="${esc(s.color)}"></i>${esc(s.label)} ${Math.round(s.pct)} %</span>`).join('');
  const avatar = d.avatar ? `<div class="avatar" data-img="${esc(d.avatar)}"></div>` : `<div class="avatar">${esc((d.name || '?')[0].toUpperCase())}</div>`;
  const chips = `
    <div class="chip">📅 <b>${d.daysPlayed}</b> jour${d.daysPlayed > 1 ? 's' : ''} joué${d.daysPlayed > 1 ? 's' : ''}</div>
    <div class="chip">🔥 <b>${d.bestStreak}</b> jour${d.bestStreak > 1 ? 's' : ''} de série</div>
    <div class="chip">🏆 <b>${d.trophies}</b> trophée${d.trophies > 1 ? 's' : ''}</div>`;
  const brand = `<div class="brand"><img src="../assets/icon.png" alt="">Pulse<span class="month">${esc(d.period)}</span></div>`;
  const who = `<div class="who">${avatar}<div><h1>${esc(d.name)}</h1><p>${esc(d.subtitle)}</p></div></div>`;
  const podiumBlock = d.top.length ? `<div class="top"><h3>Mon podium</h3><div class="podium">${podium}</div></div>` : '';

  card.innerHTML = `<div class="bg" ${d.bg ? `data-img="${esc(d.bg)}"` : ''}></div>` + (d.format === 'tall'
    ? `<div class="in">${brand}${who}
        <div class="big"><small>TEMPS DE JEU · ${esc(d.period.toUpperCase())}</small><b>${big}</b></div>
        ${podiumBlock}
        <div class="chips center">${chips}</div>
        <div class="foot"><span>Fait avec Pulse Launcher</span><span>${esc(d.period)}</span></div></div>`
    : `<div class="in">
        <div class="left">${brand}${who}
          <div class="big"><small>TEMPS DE JEU · ${esc(d.period.toUpperCase())}</small><b>${big}</b></div>
          <div class="chips">${chips}</div></div>
        <div class="right">${podiumBlock}
          ${d.split.length ? `<div class="split"><div class="bar">${split}</div><div class="leg">${legend}</div></div>` : ''}
          <div class="foot"><span>Fait avec Pulse Launcher</span><span>github.com/ShadowPulsOff/pulse-launcher</span></div></div></div>`);

  // Styles appliqués en JavaScript (la sécurité de la page interdit les styles écrits dans le HTML)
  card.querySelectorAll('[data-w]').forEach(e => { e.style.width = `${e.dataset.w}%`; });
  card.querySelectorAll('[data-color]').forEach(e => { e.style.background = e.dataset.color; });

  // Chargement des images (avec plan B si une jaquette manque)
  const urls = [];
  card.querySelectorAll('[data-img]').forEach(e => {
    e.style.backgroundImage = url(e.dataset.img);
    urls.push({ el: e, src: e.dataset.img });
  });
  card.querySelectorAll('img').forEach(i => urls.push({ el: i, src: i.src, img: true }));
  let left = urls.length;
  const done = () => { if (--left <= 0) setTimeout(() => { document.title = 'ready'; }, 120); };
  if (!left) document.title = 'ready';
  for (const u of urls) {
    const im = new Image();
    im.onload = done;
    im.onerror = () => {
      const fb = u.el.dataset && u.el.dataset.fallback;
      if (fb && u.src !== fb) {
        u.src = fb;
        u.el.style.backgroundImage = url(fb);
        im.src = fb;
      } else {
        if (u.el.classList && u.el.classList.contains('art')) u.el.classList.add('noimg');
        done();
      }
    };
    im.src = u.src;
  }
  setTimeout(() => { document.title = 'ready'; }, 6000);
})();
