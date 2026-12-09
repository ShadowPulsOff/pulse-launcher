// Stats de jeux : World of Tanks (API officielle Wargaming), Steam (stats + succès),
// Valorant (API non officielle HenrikDev) et lien COD Tracker pour Call of Duty.
const cache = new Map(); // clé -> { at, value }
const TTL = 30 * 60000;

async function cached(key, fn) {
  const c = cache.get(key);
  if (c && Date.now() - c.at < TTL) return c.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function getJson(url, headers = {}) {
  const r = await fetch(url, { headers });
  if (!r.ok) {
    const e = new Error(`HTTP ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return r.json();
}

const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// =====================================================================
// World of Tanks
// =====================================================================
const WOT_HOST = { eu: 'api.worldoftanks.eu', na: 'api.worldoftanks.com', asia: 'api.worldoftanks.asia' };
const WN8_URL = 'https://static.modxvm.com/wn8-data-exp/json/wg/wn8exp.json';
let wn8Expected = null;

async function loadWn8() {
  if (wn8Expected) return wn8Expected;
  try {
    const j = await getJson(WN8_URL);
    wn8Expected = new Map((j.data || []).map(x => [x.IDNum, x]));
  } catch { wn8Expected = new Map(); }
  return wn8Expected;
}

// Formule WN8 classique (somme des valeurs attendues char par char)
function computeWn8(tanks, exp) {
  let dmg = 0, spot = 0, frag = 0, def = 0, win = 0;
  let eDmg = 0, eSpot = 0, eFrag = 0, eDef = 0, eWin = 0;
  for (const t of tanks) {
    const e = exp.get(t.tank_id);
    const a = t.all;
    if (!e || !a || !a.battles) continue;
    dmg += a.damage_dealt; spot += a.spotted; frag += a.frags; def += a.dropped_capture_points; win += a.wins;
    eDmg += e.expDamage * a.battles; eSpot += e.expSpot * a.battles; eFrag += e.expFrag * a.battles;
    eDef += e.expDef * a.battles; eWin += (e.expWinRate / 100) * a.battles;
  }
  if (!eDmg || !eWin) return null;
  const rDAMAGE = dmg / eDmg, rSPOT = spot / eSpot, rFRAG = frag / eFrag, rDEF = def / eDef, rWIN = win / eWin;
  const rWINc = Math.max(0, (rWIN - 0.71) / (1 - 0.71));
  const rDAMAGEc = Math.max(0, (rDAMAGE - 0.22) / (1 - 0.22));
  const rFRAGc = Math.max(0, Math.min(rDAMAGEc + 0.2, (rFRAG - 0.12) / (1 - 0.12)));
  const rSPOTc = Math.max(0, Math.min(rDAMAGEc + 0.1, (rSPOT - 0.38) / (1 - 0.38)));
  const rDEFc = Math.max(0, Math.min(rDAMAGEc + 0.1, (rDEF - 0.10) / (1 - 0.10)));
  return Math.round(980 * rDAMAGEc + 210 * rDAMAGEc * rFRAGc + 155 * rFRAGc * rSPOTc + 75 * rDEFc * rFRAGc + 145 * Math.min(1.8, rWINc));
}

async function wotStats(settings, data, saveData) {
  const nick = (settings.wotNick || '').trim();
  const appId = (settings.wgAppId || '').trim();
  const region = WOT_HOST[settings.wotRegion] ? settings.wotRegion : 'eu';
  if (!nick || !appId) return { kind: 'wot', setup: true };

  const host = WOT_HOST[region];
  const base = `https://${host}/wot`;
  return cached(`wot:${region}:${nick}`, async () => {
    const list = await getJson(`${base}/account/list/?application_id=${appId}&search=${encodeURIComponent(nick)}&type=exact`);
    if (list.status === 'error') return { kind: 'wot', error: list.error?.message === 'INVALID_APPLICATION_ID' ? 'ID d’application Wargaming invalide.' : 'Erreur Wargaming.' };
    const acc = (list.data || [])[0];
    if (!acc) return { kind: 'wot', error: `Pseudo « ${nick} » introuvable sur le serveur ${region.toUpperCase()}.` };

    const id = acc.account_id;
    const [info, tanksRes, exp] = await Promise.all([
      getJson(`${base}/account/info/?application_id=${appId}&account_id=${id}&fields=nickname,created_at,last_battle_time,statistics.all`),
      getJson(`${base}/tanks/stats/?application_id=${appId}&account_id=${id}&fields=tank_id,all.battles,all.wins,all.damage_dealt,all.spotted,all.frags,all.dropped_capture_points`),
      loadWn8()
    ]);
    const p = info.data?.[id];
    if (!p) return { kind: 'wot', error: 'Profil privé ou introuvable.' };
    const s = p.statistics.all;
    const tanks = tanksRes.data?.[id] || [];

    const top = [...tanks].sort((a, b) => b.all.battles - a.all.battles).slice(0, 5);
    let vehicles = {};
    if (top.length) {
      try {
        const v = await getJson(`https://${host}/wot/encyclopedia/vehicles/?application_id=${appId}&tank_id=${top.map(t => t.tank_id).join(',')}&fields=short_name,name,tier,nation,images.small_icon,images.contour_icon&language=fr`);
        vehicles = v.data || {};
      } catch {}
    }

    // Photo du jour pour calculer les 7 derniers jours
    data.wotSnaps = data.wotSnaps || {};
    const k = `${region}:${nick.toLowerCase()}`;
    const snaps = data.wotSnaps[k] || (data.wotSnaps[k] = {});
    snaps[dayKey()] = { b: s.battles, w: s.wins, d: s.damage_dealt };
    const keys = Object.keys(snaps).sort();
    while (keys.length > 60) delete snaps[keys.shift()];
    saveData(data);

    const week = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const prevDay = new Date(d); prevDay.setDate(prevDay.getDate() - 1);
      const cur = snaps[dayKey(d)];
      const prev = snaps[dayKey(prevDay)];
      week.push(cur && prev ? { b: cur.b - prev.b, w: cur.w - prev.w, d: cur.d - prev.d } : null);
    }

    const per = (x) => (s.battles ? x / s.battles : 0);
    return {
      kind: 'wot',
      nickname: p.nickname,
      region,
      createdAt: p.created_at * 1000,
      lastBattle: p.last_battle_time * 1000,
      battles: s.battles,
      winRate: per(s.wins) * 100,
      avgDamage: per(s.damage_dealt),
      avgFrags: per(s.frags),
      accuracy: s.shots ? (s.hits / s.shots) * 100 : 0,
      survival: per(s.survived_battles) * 100,
      wn8: computeWn8(tanks, exp),
      tanks: top.map(t => {
        const v = vehicles[t.tank_id] || {};
        return {
          name: v.short_name || v.name || `Char ${t.tank_id}`,
          tier: v.tier || null,
          icon: v.images?.small_icon || v.images?.contour_icon || null,
          battles: t.all.battles,
          winRate: t.all.battles ? (t.all.wins / t.all.battles) * 100 : 0,
          avgDamage: t.all.battles ? t.all.damage_dealt / t.all.battles : 0
        };
      }),
      week,
      profileUrl: `https://tomato.gg/stats/${region.toUpperCase()}/${encodeURIComponent(p.nickname)}=${id}`
    };
  });
}

// =====================================================================
// Steam : stats du jeu + succès
// =====================================================================
const STEAM_STATS = {
  381210: { // Dead by Daylight
    title: 'Dead by Daylight',
    stats: [
      ['DBD_BloodwebPoints', 'points de sang gagnés', 'int'],
      ['DBD_Escape', 'évasions', 'int'],
      ['DBD_EscapeThroughHatch', 'évasions par la trappe', 'int'],
      ['DBD_GeneratorPct_float', 'générateurs réparés', 'float'],
      ['DBD_HealPct_float', 'survivants soignés', 'float'],
      ['DBD_UnhookOrHeal', 'survivants décrochés', 'int'],
      ['DBD_SkillCheckSuccess', 'tests d’habileté réussis', 'int'],
      ['DBD_SacrificedCampers', 'sacrifices (tueur)', 'int'],
      ['DBD_KilledCampers', 'mises à mort (tueur)', 'int']
    ]
  },
  730: { // Counter-Strike 2
    title: 'Counter-Strike 2',
    stats: [
      ['total_kills', 'éliminations', 'int'],
      ['total_deaths', 'morts', 'int'],
      ['total_matches_won', 'matchs gagnés', 'int'],
      ['total_mvps', 'MVP', 'int'],
      ['total_kills_headshot', 'éliminations en headshot', 'int'],
      ['total_time_played', 'heures de jeu', 'hours']
    ],
    derived: (v) => {
      const out = [];
      if (v.total_kills && v.total_deaths) out.push(['K/D', (v.total_kills / v.total_deaths).toFixed(2).replace('.', ',')]);
      if (v.total_kills && v.total_kills_headshot) out.push(['de headshots', `${Math.round((v.total_kills_headshot / v.total_kills) * 100)} %`]);
      if (v.total_shots_fired && v.total_shots_hit) out.push(['de précision', `${Math.round((v.total_shots_hit / v.total_shots_fired) * 100)} %`]);
      return out;
    }
  }
};

async function steamStats(appid, settings, detectSteamId) {
  const key = (settings.steamApiKey || '').trim();
  const steamId = (settings.steamId || '').trim() || detectSteamId();
  if (!key) return { kind: 'steam', setup: true };
  if (!steamId) return { kind: 'steam', error: 'Compte Steam introuvable : indique ton ID Steam dans les Réglages.' };

  return cached(`steam:${appid}:${steamId}`, async () => {
    const api = 'https://api.steampowered.com';
    const [schema, ach, stats, globalPct] = await Promise.all([
      getJson(`${api}/ISteamUserStats/GetSchemaForGame/v2/?key=${key}&appid=${appid}&l=french`).catch(e => ({ error: e })),
      getJson(`${api}/ISteamUserStats/GetPlayerAchievements/v1/?key=${key}&steamid=${steamId}&appid=${appid}&l=french`).catch(e => ({ error: e })),
      STEAM_STATS[appid] ? getJson(`${api}/ISteamUserStats/GetUserStatsForGame/v2/?key=${key}&steamid=${steamId}&appid=${appid}`).catch(() => null) : Promise.resolve(null),
      getJson(`${api}/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid=${appid}`).catch(() => null)
    ]);
    if (schema.error && schema.error.status === 403) return { kind: 'steam', error: 'Clé API Steam refusée : vérifie-la dans les Réglages.' };

    // Succès
    const defs = new Map((schema?.game?.availableGameStats?.achievements || []).map(a => [a.name, a]));
    const pct = new Map((globalPct?.achievementpercentages?.achievements || []).map(a => [a.name, Number(a.percent)]));
    let achievements = null;
    if (ach && !ach.error && ach.playerstats && ach.playerstats.success !== false && defs.size) {
      const list = (ach.playerstats.achievements || []).map(a => {
        const d = defs.get(a.apiname) || {};
        return {
          name: d.displayName || a.name || a.apiname,
          desc: d.description || '',
          icon: a.achieved ? d.icon : d.icongray,
          achieved: !!a.achieved,
          at: (a.unlocktime || 0) * 1000,
          rarity: pct.get(a.apiname) ?? null
        };
      });
      const unlocked = list.filter(a => a.achieved);
      achievements = {
        total: list.length,
        unlocked: unlocked.length,
        recent: [...unlocked].sort((a, b) => b.at - a.at).slice(0, 5),
        rarest: [...unlocked].filter(a => a.rarity !== null).sort((a, b) => a.rarity - b.rarity)[0] || null,
        next: list.filter(a => !a.achieved && a.rarity !== null).sort((a, b) => b.rarity - a.rarity).slice(0, 3)
      };
    } else if (ach && ach.error && ach.error.status === 403) {
      return { kind: 'steam', error: 'Ton profil Steam est privé : mets « Détails du jeu » en Public dans tes paramètres de confidentialité Steam.' };
    }

    // Stats propres au jeu (DBD, CS2)
    let tiles = [];
    const conf = STEAM_STATS[appid];
    if (conf && stats?.playerstats?.stats) {
      const v = Object.fromEntries(stats.playerstats.stats.map(s => [s.name, s.value]));
      for (const [k, label, type] of conf.stats) {
        if (v[k] === undefined) continue;
        const val = type === 'hours' ? Math.round(v[k] / 3600) : type === 'float' ? Math.round(v[k]) : v[k];
        tiles.push([label, val.toLocaleString('fr-FR')]);
      }
      if (conf.derived) tiles = [...conf.derived(v).map(([l, val]) => [l, val]), ...tiles];
    }
    return { kind: 'steam', tiles: tiles.slice(0, 8), achievements, statsTitle: conf ? conf.title : null };
  });
}

// =====================================================================
// Valorant (API HenrikDev, non officielle)
// =====================================================================
async function valorantStats(settings) {
  const riotId = (settings.valRiotId || '').trim();
  const key = (settings.henrikKey || '').trim();
  const region = settings.valRegion || 'eu';
  if (!riotId || !key || !riotId.includes('#')) return { kind: 'valorant', setup: true };
  const [name, tag] = riotId.split('#');

  return cached(`val:${region}:${riotId}`, async () => {
    const H = { Authorization: key };
    const base = 'https://api.henrikdev.xyz/valorant';
    let mmr;
    let matches;
    let account;
    try {
      [account, mmr, matches] = await Promise.all([
        getJson(`${base}/v1/account/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`, H).catch(() => null),
        getJson(`${base}/v2/mmr/${region}/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`, H),
        getJson(`${base}/v3/matches/${region}/${encodeURIComponent(name)}/${encodeURIComponent(tag)}?mode=competitive&size=10`, H).catch(() => null)
      ]);
    } catch (e) {
      if (e.status === 401 || e.status === 403) return { kind: 'valorant', error: 'Clé HenrikDev refusée : vérifie-la dans les Réglages.' };
      if (e.status === 404) return { kind: 'valorant', error: `Riot ID « ${riotId} » introuvable.` };
      return { kind: 'valorant', error: 'Le service de stats Valorant ne répond pas pour l’instant.' };
    }
    const cur = mmr.data?.current_data || {};
    const games = (matches?.data || []);
    let wins = 0, kills = 0, deaths = 0, assists = 0, hs = 0, shots = 0;
    const agents = {};
    for (const m of games) {
      const me = (m.players?.all_players || []).find(p => p.name?.toLowerCase() === name.toLowerCase() && p.tag?.toLowerCase() === tag.toLowerCase());
      if (!me) continue;
      const team = (me.team || '').toLowerCase();
      if (m.teams?.[team]?.has_won) wins++;
      kills += me.stats?.kills || 0; deaths += me.stats?.deaths || 0; assists += me.stats?.assists || 0;
      hs += me.stats?.headshots || 0;
      shots += (me.stats?.headshots || 0) + (me.stats?.bodyshots || 0) + (me.stats?.legshots || 0);
      const a = agents[me.character] || (agents[me.character] = { name: me.character, games: 0, icon: me.assets?.agent?.small || null });
      a.games++;
    }
    return {
      kind: 'valorant',
      riotId,
      level: account?.data?.account_level || null,
      card: account?.data?.card?.wide || null,
      rank: cur.currenttierpatched || 'Non classé',
      rr: cur.ranking_in_tier ?? null,
      rankIcon: cur.images?.large || cur.images?.small || null,
      peak: mmr.data?.highest_rank?.patched_tier || null,
      matches: games.length,
      winRate: games.length ? (wins / games.length) * 100 : null,
      kd: deaths ? kills / deaths : null,
      kda: games.length ? `${(kills / games.length).toFixed(1)} / ${(deaths / games.length).toFixed(1)} / ${(assists / games.length).toFixed(1)}`.replace(/\./g, ',') : null,
      hsPct: shots ? (hs / shots) * 100 : null,
      agents: Object.values(agents).sort((a, b) => b.games - a.games).slice(0, 3),
      trackerUrl: `https://tracker.gg/valorant/profile/riot/${encodeURIComponent(riotId)}/overview`
    };
  });
}

// =====================================================================
// Choix de la source de stats selon le jeu
// =====================================================================
const isWot = (g) => g.source === 'wargaming' && /tank/i.test(g.name);
const isValorant = (g) => g.source === 'riot' && /valorant/i.test(g.riotProduct || g.name);
const isCod = (g) => /call of duty|warzone|black ops|modern warfare/i.test(g.name);

function statsKind(g) {
  if (isWot(g)) return 'wot';
  if (isValorant(g)) return 'valorant';
  if (isCod(g)) return 'cod';
  if (g.source === 'steam' && g.appid) return 'steam';
  return null;
}

function register({ ipcMain, loadData, saveData, allGames, detectSteamId }) {
  ipcMain.handle('gamestats:get', async (_e, id, force) => {
    const data = loadData();
    const g = allGames(data).find(x => x.id === id);
    if (!g) return null;
    const kind = statsKind(g);
    if (!kind) return null;
    if (force) for (const k of [...cache.keys()]) cache.delete(k);
    try {
      if (kind === 'wot') return await wotStats(data.settings, data, saveData);
      if (kind === 'valorant') return await valorantStats(data.settings);
      if (kind === 'steam') return await steamStats(g.appid, data.settings, detectSteamId);
      if (kind === 'cod') return { kind: 'cod', url: 'https://cod.tracker.gg/' };
    } catch {
      return { kind, error: 'Impossible de charger les stats (pas d’internet ?).' };
    }
    return null;
  });
}

module.exports = { register, statsKind };
