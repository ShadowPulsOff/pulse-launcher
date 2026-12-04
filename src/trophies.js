// Trophées Pulse : la liste, et le calcul de ta progression.
const TROPHIES = [
  // Débuts
  { id: 'first', cat: 'Débuts', icon: '🚀', tier: 'bronze', name: 'Premier décollage', desc: 'Lance ton premier jeu avec Pulse', goal: 1, value: s => s.launches },
  { id: 'launch50', cat: 'Débuts', icon: '🎯', tier: 'argent', name: 'Habitué', desc: 'Lance 50 jeux avec Pulse', goal: 50, value: s => s.launches },
  { id: 'launch250', cat: 'Débuts', icon: '🛰', tier: 'or', name: 'Pilier de Pulse', desc: 'Lance 250 jeux avec Pulse', goal: 250, value: s => s.launches },

  // Collection
  { id: 'lib10', cat: 'Collection', icon: '📚', tier: 'bronze', name: 'Collectionneur', desc: 'Aie 10 jeux installés', goal: 10, value: s => s.installed },
  { id: 'lib50', cat: 'Collection', icon: '🗄', tier: 'argent', name: 'Grosse bibliothèque', desc: 'Aie 50 jeux installés', goal: 50, value: s => s.installed },
  { id: 'lib100', cat: 'Collection', icon: '🏛', tier: 'or', name: 'Archiviste', desc: 'Aie 100 jeux installés', goal: 100, value: s => s.installed },
  { id: 'plat3', cat: 'Collection', icon: '🌐', tier: 'argent', name: 'Multi-plateforme', desc: 'Aie des jeux sur 3 plateformes', goal: 3, value: s => s.platforms },
  { id: 'plat5', cat: 'Collection', icon: '🪐', tier: 'or', name: 'Touche-à-tout', desc: 'Aie des jeux sur 5 plateformes', goal: 5, value: s => s.platforms },
  { id: 'fav5', cat: 'Collection', icon: '⭐', tier: 'bronze', name: 'Coups de cœur', desc: 'Mets 5 jeux en favoris', goal: 5, value: s => s.favorites },

  // Temps de jeu
  { id: 'h10', cat: 'Temps de jeu', icon: '⏱', tier: 'bronze', name: 'Échauffement', desc: '10 h de jeu au total', goal: 10, value: s => s.totalHours, unit: 'h' },
  { id: 'h100', cat: 'Temps de jeu', icon: '🎮', tier: 'argent', name: 'Joueur confirmé', desc: '100 h de jeu au total', goal: 100, value: s => s.totalHours, unit: 'h' },
  { id: 'h500', cat: 'Temps de jeu', icon: '🛡', tier: 'or', name: 'Vétéran', desc: '500 h de jeu au total', goal: 500, value: s => s.totalHours, unit: 'h' },
  { id: 'h1000', cat: 'Temps de jeu', icon: '👑', tier: 'platine', name: 'Légende', desc: '1 000 h de jeu au total', goal: 1000, value: s => s.totalHours, unit: 'h' },
  { id: 'one100', cat: 'Temps de jeu', icon: '💍', tier: 'or', name: 'Fidèle', desc: '100 h sur un seul jeu', goal: 100, value: s => s.topHours, unit: 'h' },
  { id: 'marathon', cat: 'Temps de jeu', icon: '🏃', tier: 'argent', name: 'Marathon', desc: '4 h de jeu en une seule journée', goal: 4, value: s => s.bestDayHours, unit: 'h' },

  // Séries
  { id: 'streak3', cat: 'Séries', icon: '🔥', tier: 'bronze', name: 'Ça chauffe', desc: '3 jours de jeu d’affilée', goal: 3, value: s => s.bestStreak, unit: 'j' },
  { id: 'streak7', cat: 'Séries', icon: '☄', tier: 'argent', name: 'Semaine parfaite', desc: '7 jours de jeu d’affilée', goal: 7, value: s => s.bestStreak, unit: 'j' },
  { id: 'streak30', cat: 'Séries', icon: '🌋', tier: 'platine', name: 'Inarrêtable', desc: '30 jours de jeu d’affilée', goal: 30, value: s => s.bestStreak, unit: 'j' },

  // Backlog
  { id: 'done1', cat: 'Backlog', icon: '🏁', tier: 'bronze', name: 'Mission accomplie', desc: 'Marque un jeu comme fini', goal: 1, value: s => s.finished },
  { id: 'done10', cat: 'Backlog', icon: '🎖', tier: 'or', name: 'Finisseur', desc: 'Finis 10 jeux', goal: 10, value: s => s.finished },
  { id: 'done25', cat: 'Backlog', icon: '💎', tier: 'platine', name: 'Backlog vaincu', desc: 'Finis 25 jeux', goal: 25, value: s => s.finished },

  // Secrets
  { id: 'night', cat: 'Secrets', icon: '🦉', tier: 'argent', name: 'Oiseau de nuit', desc: 'Lance un jeu entre minuit et 5 h', goal: 1, value: s => (s.nightOwl ? 1 : 0) },
  { id: 'wheel', cat: 'Secrets', icon: '🎲', tier: 'bronze', name: 'Le destin a parlé', desc: 'Lance un jeu choisi par la roue', goal: 1, value: s => (s.wheelLaunch ? 1 : 0) },
  { id: 'theme', cat: 'Secrets', icon: '🎨', tier: 'bronze', name: 'Relooking', desc: 'Change le thème de Pulse', goal: 1, value: s => (s.themeChanged ? 1 : 0) },
  { id: 'cover', cat: 'Secrets', icon: '🖼', tier: 'bronze', name: 'Décorateur', desc: 'Mets une jaquette perso sur un jeu', goal: 1, value: s => s.customCovers }
];

const TIER_LABEL = { bronze: 'Bronze', argent: 'Argent', or: 'Or', platine: 'Platine' };

// --- Outils de dates (partagés avec la page Stats)
const dayKeyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plusDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

function computeStreaks(daily) {
  const total = (k) => Object.values(daily[k] || {}).reduce((a, b) => a + b, 0);
  const played = new Set(Object.keys(daily).filter(k => total(k) >= 5 * 60000));
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let current = 0;
  let d = played.has(dayKeyOf(today)) ? today : plusDays(today, -1);
  while (played.has(dayKeyOf(d))) { current++; d = plusDays(d, -1); }

  let best = 0;
  let run = 0;
  let prev = null;
  for (const k of [...played].sort()) {
    run = prev && dayKeyOf(plusDays(prev, 1)) === k ? run + 1 : 1;
    best = Math.max(best, run);
    prev = new Date(`${k}T00:00:00`);
  }
  const bestDay = Math.max(0, ...Object.keys(daily).map(total));
  return { current, best, bestDay };
}

function trophyProgress(games, st) {
  const visibleGames = games.filter(g => !g.hidden);
  const streaks = computeStreaks(st.daily || {});
  const flags = st.flags || {};
  const s = {
    launches: flags.launches || 0,
    installed: visibleGames.length,
    platforms: new Set(visibleGames.map(g => g.source).filter(x => x !== 'manual')).size,
    favorites: games.filter(g => g.favorite).length,
    totalHours: games.reduce((a, g) => a + (g.playtime || 0), 0) / 3600000,
    topHours: Math.max(0, ...games.map(g => g.playtime || 0)) / 3600000,
    bestDayHours: streaks.bestDay / 3600000,
    bestStreak: streaks.best,
    nightOwl: flags.nightOwl,
    wheelLaunch: flags.wheelLaunch,
    themeChanged: flags.themeChanged,
    customCovers: st.customCovers || 0,
    finished: games.filter(g => g.status === 'fini').length
  };
  return TROPHIES.map(t => {
    const value = t.value(s) || 0;
    return { ...t, value, unlocked: value >= t.goal, unlockedAt: (st.badges || {})[t.id] || null };
  });
}
