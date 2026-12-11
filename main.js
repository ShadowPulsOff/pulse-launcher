// Pulse Launcher — partie "cerveau" : fenêtres, détection des jeux, lancement,
// suivi du temps de jeu, actus, sauvegarde.
const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage, Notification, clipboard } = require('electron');
const gameStats = require('./gamestats');
const path = require('path');
const fs = require('fs');
const { spawn, execFile, execSync } = require('child_process');
const { pathToFileURL } = require('url');


let win;
let splash;
let scanCache = null; // jeux trouvés au dernier scan (toutes plateformes)

const STEAM_CDN = 'https://cdn.cloudflare.steamstatic.com/steam/apps';
const steamArt = (appid) => ({
  cover: `${STEAM_CDN}/${appid}/library_600x900.jpg`,
  coverFallback: `${STEAM_CDN}/${appid}/header.jpg`,
  hero: `${STEAM_CDN}/${appid}/library_hero.jpg`
});

const exeName = (p) => (p ? path.basename(String(p)).toLowerCase() : null);
const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// =====================================================================
// Sauvegarde
// =====================================================================
const dataFile = () => path.join(app.getPath('userData'), 'jeux.json');

// Récupère les données de l'ancienne version ("Mon Launcher") si besoin
function migrateOldData() {
  if (fs.existsSync(dataFile())) return;
  for (const old of ['Mon Launcher', 'mon-launcher']) {
    const f = path.join(app.getPath('appData'), old, 'jeux.json');
    if (fs.existsSync(f)) {
      fs.mkdirSync(path.dirname(dataFile()), { recursive: true });
      fs.copyFileSync(f, dataFile());
      return;
    }
  }
}

function loadData() {
  try { migrateOldData(); } catch {}
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(dataFile(), 'utf8')); } catch {}
  const data = {
    manual: [], favorites: [], hidden: [], playtime: {}, lastPlayed: {},
    covers: {}, names: {}, autoCovers: {},
    gridArt: {},    // jaquettes trouvées sur SteamGridDB { id: { cover, hero } | null }
    status: {},     // backlog : { id: 'en-cours' | 'a-faire' | 'fini' | 'abandonne' }
    hltb: {},       // durées HowLongToBeat { id: { main, plus, full, hltbId, name } | null }
    launchOpts: {}, // options de lancement { id: { args, cwd, hideConsole } }
    heroes: {},     // fonds (bannières) choisis à la main { id: url }
    daily: {},      // { "2026-12-04": { idDuJeu: millisecondes } }
    steamSnap: {},  // dernier temps de jeu Steam connu (pour calculer les sessions)
    flags: {},      // compteurs pour les trophées (lancements, roue, thème...)
    badges: {},     // trophées débloqués { id: date }
    ...saved
  };
  data.settings = {
    minimizeOnLaunch: true,
    theme: 'neon', customPrimary: '#22d3ee', customSecondary: '#8b5cf6',
    animatedBg: true, sounds: true, volume: 0.5,
    closeToTray: true, sgdbKey: '', steamId: '',
    steamApiKey: '', wotNick: '', wotRegion: 'eu', wgAppId: '',
    valRiotId: '', valRegion: 'eu', henrikKey: '', cardName: '', cardAvatar: '',
    breakReminder: true, breakMinutes: 120, steamUpdates: true,
    bgMode: saved.settings && saved.settings.animatedBg === false ? 'none' : 'game',
    bgImage: '', bgBlur: 60, bgOpacity: 0.38,
    font: 'moderne', zoom: 1, density: 'confortable', radius: 16,
    glass: true, motion: true, glow: true,
    ...(saved.settings || {})
  };
  return data;
}

function saveData(data) {
  fs.mkdirSync(path.dirname(dataFile()), { recursive: true });
  fs.writeFileSync(dataFile(), JSON.stringify(data, null, 2));
}

function addDaily(data, id, ms, when = new Date()) {
  if (ms <= 0) return;
  const k = dayKey(when);
  data.daily[k] = data.daily[k] || {};
  data.daily[k][id] = (data.daily[k][id] || 0) + ms;
}

// =====================================================================
// Lecteur des fichiers .vdf de Steam
// =====================================================================
function parseVdf(text) {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}]/g) || [];
  let i = 0;
  const readObject = () => {
    const obj = {};
    while (i < tokens.length) {
      const t = tokens[i++];
      if (t === '}') return obj;
      const key = t.slice(1, -1).toLowerCase();
      const v = tokens[i++];
      if (v === '{') obj[key] = readObject();
      else if (v !== undefined) obj[key] = v.slice(1, -1).replace(/\\\\/g, '\\');
    }
    return obj;
  };
  return readObject();
}

const dig = (obj, ...keys) => keys.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);

// =====================================================================
// Steam
// =====================================================================
function findSteamPath() {
  try {
    const out = execSync('reg query "HKCU\\Software\\Valve\\Steam" /v SteamPath', { encoding: 'utf8', windowsHide: true });
    const m = out.match(/SteamPath\s+REG_SZ\s+(.+)/);
    if (m) return m[1].trim().replace(/\//g, '\\');
  } catch {}
  const def = 'C:\\Program Files (x86)\\Steam';
  return fs.existsSync(def) ? def : null;
}

// Temps de jeu et dernière session enregistrés par Steam
function steamStats(steam = findSteamPath()) {
  const stats = {};
  if (!steam) return stats;
  const userdata = path.join(steam, 'userdata');
  let users = [];
  try { users = fs.readdirSync(userdata); } catch { return stats; }
  for (const u of users) {
    try {
      const vdf = parseVdf(fs.readFileSync(path.join(userdata, u, 'config', 'localconfig.vdf'), 'utf8'));
      const apps = dig(vdf, 'userlocalconfigstore', 'software', 'valve', 'steam', 'apps') || {};
      for (const [id, a] of Object.entries(apps)) {
        const s = stats[id] || (stats[id] = { playtime: 0, lastPlayed: 0 });
        s.playtime = Math.max(s.playtime, (parseInt(a.playtime, 10) || 0) * 60000);
        s.lastPlayed = Math.max(s.lastPlayed, (parseInt(a.lastplayed, 10) || 0) * 1000);
      }
    } catch {}
  }
  return stats;
}

const STEAM_IGNORE = new Set(['228980', '250820', '1070560', '1391110', '1493710', '1628350']);

function scanSteam() {
  const steam = findSteamPath();
  if (!steam) return [];

  const libs = new Set([steam.toLowerCase()]);
  try {
    const vdf = parseVdf(fs.readFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), 'utf8'));
    for (const lib of Object.values(dig(vdf, 'libraryfolders') || {})) {
      if (lib && lib.path) libs.add(lib.path.toLowerCase());
    }
  } catch {}

  const stats = steamStats(steam);
  recordSteamSessions(stats);

  const games = new Map();
  for (const lib of libs) {
    const dir = path.join(lib, 'steamapps');
    let files = [];
    try { files = fs.readdirSync(dir).filter(f => /^appmanifest_\d+\.acf$/.test(f)); } catch { continue; }

    for (const f of files) {
      try {
        const st = dig(parseVdf(fs.readFileSync(path.join(dir, f), 'utf8')), 'appstate') || {};
        const { appid, name, installdir } = st;
        // Mise à jour en attente : Steam a repéré une nouvelle version pas encore téléchargée
        const flags = parseInt(st.stateflags, 10) || 0;
        const target = st.targetbuildid && st.targetbuildid !== '0' ? st.targetbuildid : null;
        const updatePending = !!(flags & 2) || (!!target && target !== st.buildid);
        const left = (parseInt(st.bytestodownload, 10) || 0) - (parseInt(st.bytesdownloaded, 10) || 0);
        if (!appid || !name || STEAM_IGNORE.has(appid)) continue;
        if (/redistributable|proton|steam linux runtime|steamworks|steamvr/i.test(name)) continue;
        games.set(appid, {
          id: `steam-${appid}`,
          name,
          source: 'steam',
          appid,
          folder: installdir ? path.join(dir, 'common', installdir) : null,
          playtime: stats[appid]?.playtime || 0,
          lastPlayed: stats[appid]?.lastPlayed || 0,
          updatePending,
          updateSize: updatePending && left > 0 ? left : 0,
          ...steamArt(appid)
        });
      } catch {}
    }
  }
  return [...games.values()];
}

// Steam ne donne qu'un total : on compare avec le total précédent
// pour savoir combien de temps tu as joué depuis, et on le range dans la journée.
function recordSteamSessions(stats) {
  const data = loadData();
  let changed = false;
  for (const [appid, s] of Object.entries(stats)) {
    const id = `steam-${appid}`;
    const before = data.steamSnap[id];
    if (before === undefined) { data.steamSnap[id] = s.playtime; changed = true; continue; }
    const delta = s.playtime - before;
    if (delta > 0) {
      addDaily(data, id, delta, s.lastPlayed ? new Date(s.lastPlayed) : new Date());
      data.steamSnap[id] = s.playtime;
      changed = true;
    }
  }
  if (changed) saveData(data);
  return changed;
}

// =====================================================================
// Epic Games
// =====================================================================
function scanEpic() {
  const dir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.item')); } catch { return []; }

  const games = [];
  for (const f of files) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (!j.DisplayName || !j.LaunchExecutable || j.bIsIncompleteInstall) continue;
      if (Array.isArray(j.AppCategories) && !j.AppCategories.includes('games')) continue;
      const key = encodeURIComponent(`${j.CatalogNamespace}:${j.CatalogItemId}:${j.AppName}`);
      games.push({
        id: `epic-${j.AppName}`,
        name: j.DisplayName,
        source: 'epic',
        exe: path.join(j.InstallLocation, j.LaunchExecutable),
        folder: j.InstallLocation,
        launchUri: `com.epicgames.launcher://apps/${key}?action=launch&silent=true`
      });
    } catch {}
  }
  return games;
}

// =====================================================================
// Windows : Xbox + registre (Ubisoft, EA, Rockstar, Battle.net, GOG)
// Un seul script PowerShell qui renvoie tout en JSON.
// =====================================================================
const WINDOWS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# --- Xbox (Game Pass / Microsoft Store)
$start = @{}
Get-StartApps | ForEach-Object { $start[$_.AppID] = $_.Name }
$xbox = @()
Get-AppxPackage | Where-Object { -not $_.IsFramework -and $_.InstallLocation } | ForEach-Object {
  $loc = $_.InstallLocation
  $cfg = Join-Path $loc 'MicrosoftGame.config'
  if (-not (Test-Path $cfg)) { return }
  $pfn = $_.PackageFamilyName
  $aumid = $start.Keys | Where-Object { $_ -like "$pfn!*" } | Select-Object -First 1
  if (-not $aumid) { return }
  $logo = $null; $exe = $null
  try {
    [xml]$x = Get-Content -LiteralPath $cfg -Raw
    $sv = $x.Game.ShellVisuals
    if ($sv.Square150x150Logo) { $logo = Join-Path $loc $sv.Square150x150Logo }
    elseif ($sv.StoreLogo) { $logo = Join-Path $loc $sv.StoreLogo }
    $e = @($x.Game.ExecutableList.Executable) | Select-Object -First 1
    if ($e) { $exe = $e.Name }
  } catch {}
  $xbox += [pscustomobject]@{ name = $start[$aumid]; aumid = $aumid; pfn = $pfn; loc = $loc; logo = $logo; exe = $exe }
}

# --- Programmes installés (pour Ubisoft, EA, Rockstar, Battle.net)
$uninstall = @()
foreach ($root in @(
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall')) {
  Get-ChildItem $root | ForEach-Object {
    $p = Get-ItemProperty $_.PSPath
    if ($p.DisplayName) {
      $uninstall += [pscustomobject]@{ key = $_.PSChildName; name = $p.DisplayName; publisher = $p.Publisher; loc = $p.InstallLocation; uninst = $p.UninstallString; icon = $p.DisplayIcon }
    }
  }
}

# --- EA : les jeux EA ont un fichier __Installer\\installerdata.xml
$ea = @()
foreach ($u in $uninstall) {
  if (-not $u.loc) { continue }
  $f = Join-Path $u.loc '__Installer\\installerdata.xml'
  if (-not (Test-Path $f)) { continue }
  try {
    [xml]$d = Get-Content -LiteralPath $f -Raw
    $ids = @($d.SelectNodes('//contentID') | ForEach-Object { $_.InnerText.Trim() } | Where-Object { $_ })
    $fp = ($d.SelectNodes('//runtime/launcher/filePath') | Select-Object -First 1).InnerText
    $ea += [pscustomobject]@{ name = $u.name; loc = $u.loc; ids = $ids; exe = $fp }
  } catch {}
}

# --- GOG
$gog = @()
Get-ChildItem 'HKLM:\\SOFTWARE\\WOW6432Node\\GOG.com\\Games' | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath
  if ($p.gameName -and $p.exe) {
    $gog += [pscustomobject]@{ id = "$($p.gameID)"; name = $p.gameName; path = $p.path; exe = $p.exe; workDir = $p.workingDir; args = $p.launchParam }
  }
}

# --- Ubisoft Connect
$ubi = @()
Get-ChildItem 'HKLM:\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs' | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath
  if ($p.InstallDir) { $ubi += [pscustomobject]@{ id = $_.PSChildName; dir = $p.InstallDir } }
}

$result = [pscustomobject]@{ xbox = @($xbox); uninstall = @($uninstall); ea = @($ea); gog = @($gog); ubisoft = @($ubi) }
ConvertTo-Json -InputObject $result -Compress -Depth 5
`;

function runWindowsScan() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    const encoded = Buffer.from(WINDOWS_SCRIPT, 'utf16le').toString('base64');
    execFile('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, maxBuffer: 20 * 1024 * 1024, timeout: 60000 },
      (_err, stdout) => {
        try { resolve(JSON.parse((stdout || '').trim())); } catch { resolve(null); }
      });
  });
}

const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []);
const fileUrlIfExists = (p) => (p && fs.existsSync(p) ? pathToFileURL(p).href : null);

function xboxGames(r) {
  return arr(r.xbox).filter(x => x && x.name && x.aumid).map(x => ({
    id: `xbox-${x.pfn}`,
    name: x.name,
    source: 'xbox',
    aumid: x.aumid,
    folder: x.loc,
    exe: x.exe ? path.join(x.loc, x.exe) : null,
    icon: fileUrlIfExists(x.logo)
  }));
}

function ubisoftGames(r) {
  const uninstall = arr(r.uninstall);
  return arr(r.ubisoft).map(u => {
    const entry = uninstall.find(e => e.key === `Uplay Install ${u.id}`);
    const dir = String(u.dir).replace(/\//g, '\\').replace(/\\$/, '');
    const name = entry?.name || path.basename(dir);
    if (!name || /ubisoft connect|uplay/i.test(name)) return null;
    return { id: `ubisoft-${u.id}`, name, source: 'ubisoft', ubiId: u.id, folder: dir };
  }).filter(Boolean);
}

function eaGames(r) {
  return arr(r.ea).filter(e => e.name && arr(e.ids).length).map(e => {
    // filePath ressemble à "[HKEY...\\Install Dir]jeu.exe"
    const exeRel = e.exe ? String(e.exe).replace(/^\[[^\]]*\]/, '') : null;
    return {
      id: `ea-${arr(e.ids)[0]}`,
      name: e.name,
      source: 'ea',
      eaIds: arr(e.ids),
      folder: e.loc,
      exe: exeRel ? path.join(e.loc, exeRel) : null
    };
  });
}

// Exécutables connus des jeux Rockstar (pour le suivi du temps de jeu)
const ROCKSTAR_EXE = { gta5: 'GTA5.exe', gta5_enhanced: 'GTA5_Enhanced.exe', rdr2: 'RDR2.exe', lanoire: 'LANoire.exe', mp3: 'MaxPayne3.exe', gtasa: 'SanAndreas.exe' };

function rockstarGames(r) {
  return arr(r.uninstall).map(u => {
    const m = /rockstar games/i.test(u.uninst || '') && String(u.uninst).match(/-uninstall=([\w-]+)/i);
    if (!m) return null;
    const titleId = m[1].toLowerCase();
    if (['launcher', 'socialclub', 'rockstarlauncher'].includes(titleId)) return null;
    const launcherExe = (String(u.uninst).match(/"?([^"]*?\\)[^\\"]*uninstall\.exe/i) || [])[1];
    const folder = u.loc ? String(u.loc).replace(/"/g, '').replace(/\\$/, '') : null;
    return {
      id: `rockstar-${titleId}`,
      name: u.name,
      source: 'rockstar',
      titleId,
      launcher: launcherExe ? path.join(launcherExe, 'Launcher.exe') : null,
      folder,
      exe: folder && ROCKSTAR_EXE[titleId] ? path.join(folder, ROCKSTAR_EXE[titleId]) : null
    };
  }).filter(Boolean);
}

// Codes de lancement Battle.net (uid du jeu -> code)
const BNET_CODES = {
  prometheus: 'Pro', wow: 'WoW', wow_classic: 'WoWC', wow_classic_era: 'WoWC', fenris: 'Fen',
  diablo3: 'D3', osi: 'OSI', anbs: 'ANBS', hs_beta: 'WTCG', s2: 'S2', s1: 'S1', heroes: 'Hero',
  w3: 'W3', odin: 'ODIN', auks: 'AUKS', lazarus: 'LAZR', viper: 'VIPR', zeus: 'ZEUS', fore: 'FORE', rtro: 'RTRO'
};

function battlenetGames(r) {
  return arr(r.uninstall).map(u => {
    const s = String(u.uninst || '');
    if (!/battle\.net/i.test(s)) return null;
    const m = s.match(/--uid=([\w-]+)/i);
    if (!m) return null;
    const uid = m[1].toLowerCase();
    if (uid === 'battle.net' || uid === 'bna') return null;
    const code = BNET_CODES[uid] || BNET_CODES[uid.replace(/_.*$/, '')] || null;
    const icon = u.icon ? String(u.icon).replace(/"/g, '').replace(/,\s*-?\d+$/, '') : null;
    return {
      id: `battlenet-${uid}`,
      name: u.name,
      source: 'battlenet',
      bnetCode: code,
      folder: u.loc ? String(u.loc).replace(/"/g, '') : null,
      exe: icon && /\.exe$/i.test(icon) ? icon : null
    };
  }).filter(Boolean);
}

// Riot Games : Valorant, League of Legends, Legends of Runeterra...
// Le désinstalleur ressemble à : "...\RiotClientServices.exe" --uninstall-product=valorant --uninstall-patchline=live
const RIOT_EXE = { valorant: 'VALORANT-Win64-Shipping.exe', league_of_legends: 'League of Legends.exe', bacon: 'LoR.exe' };

function riotGames(r) {
  return arr(r.uninstall).map(u => {
    const s = String(u.uninst || '');
    const product = (s.match(/--uninstall-product=([\w-]+)/i) || [])[1];
    if (!product || /^riot[_-]?client$/i.test(product)) return null; // le Riot Client lui-même n'est pas un jeu
    const patchline = (s.match(/--uninstall-patchline=([\w-]+)/i) || [])[1] || 'live';
    const client = (s.match(/"([^"]*RiotClientServices\.exe)"/i) || s.match(/^(\S*RiotClientServices\.exe)/i) || [])[1];
    const folder = u.loc ? String(u.loc).replace(/"/g, '').replace(/[\\/]$/, '') : null;
    const icon = u.icon ? String(u.icon).replace(/"/g, '').replace(/,\s*-?\d+$/, '') : null;
    let exe = null;
    if (folder && RIOT_EXE[product.toLowerCase()]) {
      const candidates = [path.join(folder, RIOT_EXE[product.toLowerCase()]), path.join(folder, 'ShooterGame', 'Binaries', 'Win64', RIOT_EXE[product.toLowerCase()]), path.join(folder, 'Game', RIOT_EXE[product.toLowerCase()])];
      exe = candidates.find(p => fs.existsSync(p)) || null;
    }
    return {
      id: `riot-${product.toLowerCase()}-${patchline.toLowerCase()}`,
      name: u.name,
      source: 'riot',
      riotProduct: product,
      riotPatchline: patchline,
      riotClient: client || null,
      folder,
      exe: exe || (icon && /\.exe$/i.test(icon) ? icon : null),
      exes: RIOT_EXE[product.toLowerCase()] ? [RIOT_EXE[product.toLowerCase()].toLowerCase()] : null
    };
  }).filter(Boolean);
}

// Wargaming Game Center : World of Tanks, World of Warships...
// Le désinstalleur passe par wgc.exe, ex. "...\\wgc.exe" --uninstall -g WOT.EU.PRODUCTION
const WG_EXE = /^(worldoftanks|worldofwarships|wowslauncher|wotlauncher|worldofwarplanes|wotblitz)\.exe$/i;

function wargamingGames(r) {
  return arr(r.uninstall).map(u => {
    const s = String(u.uninst || '');
    if (!/wgc\.exe|wargaming\.net[\\\/]gamecenter/i.test(s)) return null;
    if (/game ?center/i.test(u.name || '')) return null; // le launcher lui-même
    const gameId = (s.match(/(?:\s-g|--game_id[=\s]|--game[=\s])\s*"?([\w.\-]+)/i) || [])[1] || u.key;
    const folder = u.loc ? String(u.loc).replace(/"/g, '').replace(/[\\/]$/, '') : null;
    const icon = u.icon ? String(u.icon).replace(/"/g, '').replace(/,\s*-?\d+$/, '') : null;
    let exe = icon && /\.exe$/i.test(icon) && fs.existsSync(icon) ? icon : null;
    if (!exe && folder) {
      for (const sub of ['', 'win64', 'win32']) {
        try {
          const f = fs.readdirSync(path.join(folder, sub)).find(n => WG_EXE.test(n));
          if (f) { exe = path.join(folder, sub, f); break; }
        } catch {}
      }
    }
    if (!exe && !folder) return null;
    return {
      id: `wargaming-${String(gameId).toLowerCase()}`,
      name: String(u.name).replace(/\s*(\((EU|NA|ASIA|RU)\)|\b(EU|NA|ASIA|RU))\s*$/i, ''),
      source: 'wargaming',
      folder,
      exe
    };
  }).filter(Boolean).concat(wargamingFolders());
}

// Si le jeu n'est pas enregistré dans Windows, on regarde les dossiers habituels (C:\Games\World_of_Tanks_EU...)
function wargamingFolders() {
  if (process.platform !== 'win32') return [];
  const found = [];
  for (const d of 'CDEFGHIJ') {
    if (!fs.existsSync(`${d}:\\`)) continue;
    for (const base of [`${d}:\\Games`, `${d}:\\Wargaming.net`, `${d}:\\Program Files (x86)\\Wargaming.net`]) {
      let dirs = [];
      try { dirs = fs.readdirSync(base, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { continue; }
      for (const dir of dirs) {
        const m = dir.match(/^World_of_(Tanks|Warships|Warplanes)(?:_([A-Z]+))?/i);
        if (!m) continue;
        const folder = path.join(base, dir);
        let exe = null;
        for (const sub of ['', 'win64', 'win32']) {
          try {
            const f = fs.readdirSync(path.join(folder, sub)).find(n => WG_EXE.test(n));
            if (f) { exe = path.join(folder, sub, f); break; }
          } catch {}
        }
        if (!exe) continue;
        found.push({ id: `wargaming-${dir.toLowerCase()}`, name: `World of ${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}`, source: 'wargaming', folder, exe });
      }
    }
  }
  return found;
}

// Star Citizen : le RSI Launcher n'enregistre pas le jeu dans Windows,
// on regarde donc dans les dossiers habituels de "Roberts Space Industries".
const SC_CHANNELS = { LIVE: '', PTU: ' (PTU)', EPTU: ' (Evocati)', 'TECH-PREVIEW': ' (Tech Preview)', HOTFIX: ' (Hotfix)' };

function starCitizenGames(r) {
  if (process.platform !== 'win32') return [];
  const roots = new Set();
  let launcher = null;
  for (const u of arr(r.uninstall)) {
    if (!/rsi launcher/i.test(u.name || '') || !u.loc) continue;
    const loc = String(u.loc).replace(/"/g, '').replace(/[\\/]$/, '');
    launcher = path.join(loc, 'RSI Launcher.exe');
    roots.add(path.dirname(loc));
  }
  for (const d of 'CDEFGHIJ') {
    if (!fs.existsSync(`${d}:\\`)) continue;
    for (const p of ['Program Files\\Roberts Space Industries', 'Roberts Space Industries', 'Games\\Roberts Space Industries', 'Games', '']) {
      roots.add(p ? `${d}:\\${p}` : `${d}:\\`);
    }
  }
  const games = [];
  const seen = new Set();
  for (const root of roots) {
    const scDir = path.join(root, 'StarCitizen');
    if (!fs.existsSync(scDir)) continue;
    if (!launcher || !fs.existsSync(launcher)) {
      const l = path.join(root, 'RSI Launcher', 'RSI Launcher.exe');
      if (fs.existsSync(l)) launcher = l;
    }
    for (const [channel, suffix] of Object.entries(SC_CHANNELS)) {
      const exe = path.join(scDir, channel, 'Bin64', 'StarCitizen.exe');
      if (!fs.existsSync(exe) || seen.has(exe.toLowerCase())) continue;
      seen.add(exe.toLowerCase());
      games.push({
        id: `rsi-starcitizen-${channel.toLowerCase()}`,
        name: `Star Citizen${suffix}`,
        source: 'rsi',
        folder: path.join(scDir, channel),
        exe,
        launcher
      });
    }
  }
  return games.map(g => ({ ...g, launcher: g.launcher || launcher }));
}

function gogGames(r) {
  return arr(r.gog).map(g => ({
    id: `gog-${g.id}`,
    name: g.name,
    source: 'gog',
    exe: g.exe,
    workDir: g.workDir || g.path,
    args: g.args || '',
    folder: g.path
  }));
}

const normalize = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[™®©]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Pour les jeux dont on ne connaît pas le .exe (Steam...), on liste les .exe de leur dossier
const NOT_GAME_EXE = /unins|crash|redist|setup|install|vc_?redist|dxsetup|directx|dotnet|helper|report|easyanticheat|eac_|battleye|be_service|ue4prereq|prereq|updater|cefprocess|webhelper|launcherpatcher|socialclub|touchup/i;

function findExes(folder, depth = 0, out = new Set(), budget = { n: 600 }) {
  if (!folder || depth > 2 || budget.n <= 0) return out;
  let entries = [];
  try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (--budget.n <= 0) break;
    if (e.isFile() && /\.exe$/i.test(e.name) && !NOT_GAME_EXE.test(e.name)) out.add(e.name.toLowerCase());
    else if (e.isDirectory() && !/^(_|\.)|redist|support|directx|commonredist|__installer|engine$/i.test(e.name)) {
      findExes(path.join(folder, e.name), depth + 1, out, budget);
    }
  }
  return out;
}

// Noms des launchers / outils à ne jamais afficher comme des jeux
const LAUNCHER_NAMES = /^(riot client|riot vanguard|battle net|battle net launcher|ea app|ea|origin|ubisoft connect|uplay|rockstar games launcher|rockstar games social club|social club|epic games launcher|steam|gog galaxy|xbox|xbox app|microsoft store|ea anticheat|easyanticheat|punkbuster|wargaming net game center|wargaming game center|game center|rsi launcher)$/;

async function scanAll() {
  const r = (await runWindowsScan()) || {};
  const ordered = [
    ...scanSteam(), ...scanEpic(), ...xboxGames(r), ...ubisoftGames(r),
    ...eaGames(r), ...rockstarGames(r), ...battlenetGames(r), ...riotGames(r), ...wargamingGames(r), ...starCitizenGames(r), ...gogGames(r)
  ];
  // Le même jeu peut apparaître sur 2 plateformes (ex. GTA V Steam + Rockstar) : on garde le premier
  const seenIds = new Set();
  const seenNames = new Set();
  const games = ordered.filter(g => {
    const n = normalize(g.name);
    if (LAUNCHER_NAMES.test(n)) return false; // les launchers eux-mêmes ne sont pas des jeux
    if (seenIds.has(g.id) || seenNames.has(n)) return false;
    seenIds.add(g.id);
    seenNames.add(n);
    return true;
  });
  for (const g of games) {
    g.exes = g.exes || (g.exe ? [exeName(g.exe)] : [...findExes(g.folder)].slice(0, 12));
  }
  return games;
}

// =====================================================================
// Suivi du temps de jeu (hors Steam) : on regarde toutes les 30 s
// quels jeux tournent dans le Gestionnaire des tâches.
// =====================================================================
const WATCH_EVERY = 30000;
const GENERIC_EXE = new Set(['launcher.exe', 'start.exe', 'game.exe', 'setup.exe', 'explorer.exe']);
let lastSteamCheck = 0;

function runningProcesses() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(new Set());
    execFile('tasklist.exe', ['/fo', 'csv', '/nh'], { windowsHide: true, maxBuffer: 5 * 1024 * 1024 }, (err, out) => {
      if (err) return resolve(new Set());
      const names = new Set();
      for (const line of out.split(/\r?\n/)) {
        const m = line.match(/^"([^"]+)"/);
        if (m) names.add(m[1].toLowerCase());
      }
      resolve(names);
    });
  });
}

// ---------- Rappel de pause ----------
const sessions = new Map(); // id -> { start, lastSeen, reminded }

function checkBreaks(runningGames, data) {
  const now = Date.now();
  for (const g of runningGames) {
    const s = sessions.get(g.id);
    if (!s || now - s.lastSeen > 5 * 60000) sessions.set(g.id, { start: now, lastSeen: now, reminded: 0 });
    else s.lastSeen = now;
  }
  for (const [id, s] of sessions) if (now - s.lastSeen > 5 * 60000) sessions.delete(id);

  if (!data.settings.breakReminder || !Notification.isSupported()) return;
  const every = Math.max(30, Number(data.settings.breakMinutes) || 120) * 60000;
  for (const g of runningGames) {
    const s = sessions.get(g.id);
    const elapsed = now - s.start;
    if (elapsed >= every * (s.reminded + 1)) {
      s.reminded++;
      const h = Math.floor(elapsed / 3600000);
      const min = Math.round((elapsed % 3600000) / 60000);
      const duree = h ? `${h} h${min ? ` ${String(min).padStart(2, '0')}` : ''}` : `${min} min`;
      new Notification({
        title: 'Petite pause ? 🙂',
        body: `Ça fait ${duree} que tu joues à ${data.names[g.id] || g.name}. Bois un verre d'eau, étire-toi et repose tes yeux !`,
        icon: path.join(__dirname, 'assets', 'icon.png'),
        silent: false
      }).show();
    }
  }
}

let lastFullSteamScan = Date.now();

async function watchTick() {
  try {
    if (!scanCache) return;
    const running = await runningProcesses();
    const data = loadData();
    let changed = false;
    const runningGames = [];

    for (const g of allGames(data)) {
      const exes = (g.exes || [exeName(g.exe)]).filter(e => e && !GENERIC_EXE.has(e));
      if (!exes.some(e => running.has(e))) continue;
      runningGames.push(g);
      if (g.source === 'steam') continue; // Steam compte lui-même
      data.playtime[g.id] = (data.playtime[g.id] || 0) + WATCH_EVERY;
      data.lastPlayed[g.id] = Date.now();
      addDaily(data, g.id, WATCH_EVERY);
      changed = true;
    }
    if (changed) saveData(data);
    checkBreaks(runningGames, data);

    // Steam : relit les manifestes toutes les 10 min (mises à jour en attente)
    if (Date.now() - lastFullSteamScan > 10 * 60000) {
      lastFullSteamScan = Date.now();
      const before = JSON.stringify(scanCache.filter(g => g.source === 'steam').map(g => [g.id, g.updatePending]));
      const fresh = scanSteam();
      if (JSON.stringify(fresh.map(g => [g.id, g.updatePending])) !== before) {
        fresh.forEach(g => { g.exes = (scanCache.find(x => x.id === g.id) || {}).exes || g.exes; });
        scanCache = [...fresh, ...scanCache.filter(g => g.source !== 'steam')];
        saveScanCache(scanCache);
        if (win && !win.isDestroyed()) win.webContents.send('games:changed');
      }
    }

    // Steam : relit son compteur toutes les 2 minutes
    let steamChanged = false;
    if (Date.now() - lastSteamCheck > 120000) {
      lastSteamCheck = Date.now();
      steamChanged = recordSteamSessions(steamStats());
      if (steamChanged) { scanCache = [...scanSteam(), ...scanCache.filter(g => g.source !== 'steam')]; saveScanCache(scanCache); updateTray(); }
    }

    if ((changed || steamChanged) && win && !win.isDestroyed()) win.webContents.send('games:changed');
  } catch {}
}

// =====================================================================
// Fenêtres : écran de démarrage + fenêtre principale
// =====================================================================
function createSplash() {
  splash = new BrowserWindow({
    width: 440,
    height: 440,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  splash.loadFile(path.join(__dirname, 'src', 'splash.html'));
  splash.once('ready-to-show', () => splash.show());
}

function createWindow() {
  const shownAt = Date.now();
  createSplash();

  win = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 980,
    minHeight: 620,
    show: false,
    backgroundColor: '#0b0c11',
    title: 'Pulse Launcher',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0c11', symbolColor: '#e9ebf2', height: 48 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));

  // Fermer la fenêtre = la ranger près de l'horloge (si l'option est active)
  win.on('close', (e) => {
    if (!app.isQuitting && loadData().settings.closeToTray !== false) {
      e.preventDefault();
      win.hide();
    }
  });

  // On laisse l'animation se jouer au moins 2,6 s
  win.once('ready-to-show', () => {
    const wait = Math.max(0, 2600 - (Date.now() - shownAt));
    setTimeout(() => {
      if (splash && !splash.isDestroyed()) splash.close();
      win.show();
    }, wait);
  });
}

// =====================================================================
// Mises à jour automatiques (via les "Releases" GitHub)
// =====================================================================
let autoUpdater = null;
let updateState = { state: 'idle' };

function sendUpdate(state) {
  updateState = state;
  if (win && !win.isDestroyed()) win.webContents.send('update:status', state);
}

function setupUpdater() {
  if (!app.isPackaged) return; // pas de mise à jour en mode "npm start"
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
  autoUpdater.on('update-available', (i) => sendUpdate({ state: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => sendUpdate({ state: 'uptodate' }));
  autoUpdater.on('download-progress', (p) => sendUpdate({ ...updateState, state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => sendUpdate({ state: 'ready', version: i.version }));
  autoUpdater.on('error', () => sendUpdate({ state: 'error' }));

  const check = () => autoUpdater.checkForUpdates().catch(() => sendUpdate({ state: 'error' }));
  setTimeout(check, 8000);              // au démarrage
  setInterval(check, 4 * 60 * 60000);   // puis toutes les 4 h
}

ipcMain.handle('update:get', () => ({ ...updateState, version: updateState.version, current: app.getVersion(), enabled: !!autoUpdater }));
ipcMain.handle('update:check', async () => {
  if (!autoUpdater) return { state: 'disabled' };
  try { await autoUpdater.checkForUpdates(); } catch { sendUpdate({ state: 'error' }); }
  return updateState;
});
ipcMain.handle('update:install', () => {
  if (autoUpdater && updateState.state === 'ready') {
    app.isQuitting = true;
    autoUpdater.quitAndInstall(false, true);
  }
});

// =====================================================================
// Icône près de l'horloge (zone de notification)
// =====================================================================
let tray = null;
app.isQuitting = false;

function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function updateTray() {
  if (!tray) return;
  const data = loadData();
  const recent = allGames(data)
    .filter(g => !data.hidden.includes(g.id))
    .map(g => ({ id: g.id, name: data.names[g.id] || g.name, last: Math.max(g.lastPlayed || 0, data.lastPlayed[g.id] || 0) }))
    .filter(g => g.last)
    .sort((a, b) => b.last - a.last)
    .slice(0, 6);

  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Ouvrir Pulse', click: showWindow },
    { type: 'separator' },
    { label: 'Jeux récents', enabled: false },
    ...(recent.length
      ? recent.map(g => ({ label: `▶  ${g.name.replace(/&/g, '&&')}`, click: () => launchGame(g.id, { fromTray: true }) }))
      : [{ label: 'Aucun jeu lancé pour l’instant', enabled: false }]),
    { type: 'separator' },
    { label: 'Mode manette', click: () => { showWindow(); win.webContents.send('bigpicture:open'); } },
    { type: 'separator' },
    { label: 'Quitter Pulse', click: () => { app.isQuitting = true; app.quit(); } }
  ]));
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Pulse Launcher');
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  updateTray();
}

app.setAppUserModelId('com.ethan.pulselauncher'); // nécessaire pour les notifications Windows

// Une seule fenêtre Pulse à la fois : relancer Pulse réaffiche la fenêtre existante
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    createWindow();
    createTray();
    setupUpdater();
    setInterval(watchTick, WATCH_EVERY);
  });
}
app.on('before-quit', () => { app.isQuitting = true; });
app.on('window-all-closed', () => app.quit());

// =====================================================================
// Actions demandées par l'interface
// =====================================================================
function allGames(data) {
  return [
    ...(scanCache || []),
    ...data.manual.map(g => ({ ...g, source: 'manual', folder: path.dirname(g.exe) }))
  ];
}

// ---------- Démarrage rapide : on garde le dernier scan sur le disque ----------
const scanCacheFile = () => path.join(app.getPath('userData'), 'scan-cache.json');
function loadScanCache() { try { return JSON.parse(fs.readFileSync(scanCacheFile(), 'utf8')); } catch { return null; } }
function saveScanCache(list) { try { fs.writeFileSync(scanCacheFile(), JSON.stringify(list)); } catch {} }

let backgroundScan = null;
function refreshScanInBackground() {
  if (backgroundScan) return backgroundScan;
  backgroundScan = (async () => {
    const fresh = await scanAll();
    const changed = JSON.stringify(fresh) !== JSON.stringify(scanCache);
    scanCache = fresh;
    saveScanCache(fresh);
    updateTray();
    if (changed && win && !win.isDestroyed()) win.webContents.send('games:changed');
  })().catch(() => {}).finally(() => { backgroundScan = null; });
  return backgroundScan;
}

const iconCache = new Map();

ipcMain.handle('games:list', async (_e, rescan) => {
  if (rescan) {
    scanCache = await scanAll();
    saveScanCache(scanCache);
  } else if (!scanCache) {
    const cached = loadScanCache();
    if (cached) {
      scanCache = cached;                       // affichage instantané
      setTimeout(refreshScanInBackground, 1500); // vrai scan en arrière-plan
    } else {
      scanCache = await scanAll();
      saveScanCache(scanCache);
    }
  }
  const data = loadData();
  const sgdbKey = (data.settings.sgdbKey || '').trim();
  const list = allGames(data).map(g => ({ ...g }));

  for (const g of list) {
    if (data.names[g.id]) g.name = data.names[g.id];
    const auto = data.autoCovers[g.id];
    if (!g.cover && auto) Object.assign(g, steamArt(auto));
    const grid = data.gridArt[g.id];
    if (!g.cover && grid) { g.cover = grid.cover || null; g.hero = grid.hero || g.hero; }
    if (grid && grid.hero && !g.hero) g.hero = grid.hero;
    if (data.covers[g.id]) { g.cover = data.covers[g.id]; g.coverFallback = null; }
    if (data.heroes[g.id]) g.hero = data.heroes[g.id];
    g.customCover = !!data.covers[g.id];
    g.customHero = !!data.heroes[g.id];
    if (!g.cover && !g.icon && g.exe) {
      if (!iconCache.has(g.exe)) {
        let icon = null;
        try { icon = (await app.getFileIcon(g.exe, { size: 'large' })).toDataURL(); } catch {}
        iconCache.set(g.exe, icon);
      }
      g.icon = iconCache.get(g.exe);
    }
    g.favorite = data.favorites.includes(g.id);
    g.status = data.status[g.id] || null;
    g.launchOpts = data.launchOpts[g.id] || null;
    g.optsSupported = OPTS_SOURCES.includes(g.source);
    g.statsKind = gameStats.statsKind(g);
    if (g.id in data.hltb) g.hltb = data.hltb[g.id];
    g.hidden = data.hidden.includes(g.id);
    g.lastPlayed = Math.max(g.lastPlayed || 0, data.lastPlayed[g.id] || 0);
    g.playtime = (g.playtime || 0) + (data.playtime[g.id] || 0);
    g.tracked = g.source === 'steam' || !!exeName(g.exe);
    g.hasNews = !!(g.appid || auto);
    g.needsCover = !g.cover && (!(g.id in data.autoCovers) || (!!sgdbKey && !(g.id in data.gridArt)));
    delete g.launchUri; delete g.args;
  }
  return list;
});

// Cherche une jaquette sur Steam pour les jeux des autres plateformes
// SteamGridDB : énorme base de jaquettes faite par la communauté (clé gratuite)
async function sgdb(pathname, key) {
  const r = await fetch(`https://www.steamgriddb.com/api/v2${pathname}`, { headers: { Authorization: `Bearer ${key}` } });
  if (r.status === 401 || r.status === 403) throw new Error('cle');
  return r.json();
}

async function sgdbArt(name, key) {
  const search = await sgdb(`/search/autocomplete/${encodeURIComponent(name)}`, key);
  const results = search.data || [];
  const n = normalize(name);
  const game = results.find(x => normalize(x.name) === n) || results[0];
  if (!game) return null;
  const [grids, heroes] = await Promise.all([
    sgdb(`/grids/game/${game.id}?dimensions=600x900&types=static&nsfw=false&humor=false`, key),
    sgdb(`/heroes/game/${game.id}?types=static&nsfw=false&humor=false`, key)
  ]);
  const cover = grids.data?.[0]?.url || null;
  const hero = heroes.data?.[0]?.url || null;
  return cover || hero ? { cover, hero } : null;
}

ipcMain.handle('games:findCovers', async (_e, items) => {
  const data = loadData();
  const key = (data.settings.sgdbKey || '').trim();
  let keyError = false;
  for (const { id, name } of items) {
    // 1) Steam
    if (!(id in data.autoCovers)) {
      const n = normalize(name);
      if (!n) data.autoCovers[id] = null;
      else {
        try {
          const r = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(name)}&l=french&cc=FR`);
          const results = (await r.json()).items || [];
          const hit = results.find(it => normalize(it.name) === n)
            || results.find(it => { const m = normalize(it.name); return m.startsWith(n) || n.startsWith(m); });
          data.autoCovers[id] = hit ? String(hit.id) : null;
        } catch { /* pas d'internet : on réessaiera plus tard */ }
      }
    }
    // 2) SteamGridDB pour ce que Steam n'a pas trouvé
    if (data.autoCovers[id] === null && key && !keyError && !(id in data.gridArt)) {
      try { data.gridArt[id] = await sgdbArt(name, key); }
      catch (e) { if (e.message === 'cle') keyError = true; }
    }
  }
  saveData(data);
  return { keyError };
});

// ---------- Jeux gratuits Epic ----------
let epicCache = null;
ipcMain.handle('epic:free', async () => {
  if (epicCache && Date.now() - epicCache.at < 3600000) return epicCache.value;
  try {
    const r = await fetch('https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=fr&country=FR&allowCountries=FR');
    const elements = (await r.json())?.data?.Catalog?.searchStore?.elements || [];
    const items = [];
    for (const e of elements) {
      const isFree = (o) => o.discountSetting?.discountPercentage === 0;
      const now = (e.promotions?.promotionalOffers?.[0]?.promotionalOffers || []).find(isFree);
      const soon = (e.promotions?.upcomingPromotionalOffers?.[0]?.promotionalOffers || []).find(isFree);
      if (!now && !soon) continue;
      const offer = now || soon;
      const img = (type) => e.keyImages?.find(k => k.type === type)?.url;
      const slug = e.catalogNs?.mappings?.find(x => x.pageType === 'productHome')?.pageSlug
        || e.offerMappings?.[0]?.pageSlug
        || (e.productSlug ? e.productSlug.replace(/\/home$/, '') : null);
      items.push({
        title: e.title,
        image: img('OfferImageWide') || img('DieselStoreFrontWide') || img('Thumbnail') || img('OfferImageTall') || null,
        now: !!now,
        start: Date.parse(offer.startDate),
        end: Date.parse(offer.endDate),
        price: e.price?.totalPrice?.fmtPrice?.originalPrice || '',
        url: slug ? `https://store.epicgames.com/fr/p/${slug}` : 'https://store.epicgames.com/fr/free-games'
      });
    }
    items.sort((a, b) => (b.now - a.now) || (a.start - b.start));
    const value = { items: items.slice(0, 8) };
    epicCache = { at: Date.now(), value };
    return value;
  } catch {
    return { items: [], error: true };
  }
});

// ---------- Promos de la liste de souhaits Steam ----------
function detectSteamId() {
  const steam = findSteamPath();
  if (!steam) return null;
  try {
    const users = parseVdf(fs.readFileSync(path.join(steam, 'config', 'loginusers.vdf'), 'utf8')).users || {};
    const ids = Object.keys(users);
    return ids.find(id => users[id].mostrecent === '1') || ids[0] || null;
  } catch { return null; }
}

let wishCache = null;
ipcMain.handle('steam:deals', async (_e, force) => {
  if (!force && wishCache && Date.now() - wishCache.at < 3600000) return wishCache.value;
  const steamId = (loadData().settings.steamId || '').trim() || detectSteamId();
  if (!steamId) return { items: [], reason: 'nosteam' };
  try {
    const r = await fetch(`https://api.steampowered.com/IWishlistService/GetWishlist/v1/?steamid=${encodeURIComponent(steamId)}`);
    const ids = ((await r.json())?.response?.items || []).map(i => i.appid);
    if (!ids.length) return { items: [], reason: 'empty' };

    const deals = [];
    for (let i = 0; i < ids.length; i += 40) {
      const chunk = ids.slice(i, i + 40);
      const pr = await fetch(`https://store.steampowered.com/api/appdetails?appids=${chunk.join(',')}&cc=fr&filters=price_overview`);
      const pj = await pr.json();
      for (const id of chunk) {
        const p = pj?.[id]?.data?.price_overview;
        if (p && p.discount_percent > 0) deals.push({ appid: id, discount: p.discount_percent, initial: p.initial_formatted, final: p.final_formatted });
      }
    }
    deals.sort((a, b) => b.discount - a.discount);
    const top = deals.slice(0, 12);
    for (const d of top) {
      try {
        const nr = await fetch(`https://store.steampowered.com/api/appdetails?appids=${d.appid}&cc=fr&l=french&filters=basic`);
        d.name = (await nr.json())?.[d.appid]?.data?.name || `Jeu ${d.appid}`;
      } catch { d.name = `Jeu ${d.appid}`; }
      d.image = `${STEAM_CDN}/${d.appid}/header.jpg`;
      d.url = `https://store.steampowered.com/app/${d.appid}`;
    }
    const value = { items: top, total: ids.length };
    wishCache = { at: Date.now(), value };
    return value;
  } catch {
    return { items: [], reason: 'error' };
  }
});

// ---------- Personnalisation ----------
ipcMain.handle('pick:image', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choisis une image de fond',
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
    properties: ['openFile']
  });
  return r.canceled || !r.filePaths[0] ? null : pathToFileURL(r.filePaths[0]).href;
});
ipcMain.handle('window:zoom', (_e, factor) => {
  const f = Math.min(1.4, Math.max(0.7, Number(factor) || 1));
  if (win) win.webContents.setZoomFactor(f);
});
ipcMain.handle('open:steamDownloads', () => shell.openExternal('steam://open/downloads'));

// ---------- Stats de jeux (WoT, Steam, Valorant, CoD) ----------
gameStats.register({ ipcMain, loadData, saveData, allGames, detectSteamId });

// ---------- Carte de profil à partager ----------
let lastCard = null;
ipcMain.handle('card:render', async (_e, payload) => {
  const size = payload.format === 'tall' ? { width: 1080, height: 1350 } : { width: 1200, height: 630 };
  const w = new BrowserWindow({
    show: false, frame: false, useContentSize: true, ...size,
    webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false }
  });
  try {
    const ready = new Promise((res) => {
      const t = setTimeout(res, 8000);
      w.webContents.on('page-title-updated', (_ev, title) => { if (title === 'ready') { clearTimeout(t); res(); } });
    });
    await w.loadFile(path.join(__dirname, 'src', 'card.html'), { hash: encodeURIComponent(JSON.stringify(payload)) });
    await ready;
    lastCard = await w.webContents.capturePage({ x: 0, y: 0, ...size });
    return lastCard.toDataURL();
  } finally {
    w.destroy();
  }
});
ipcMain.handle('card:copy', () => { if (lastCard) clipboard.writeImage(lastCard); return !!lastCard; });
ipcMain.handle('card:save', async (_e, fileName) => {
  if (!lastCard) return null;
  const r = await dialog.showSaveDialog(win, {
    title: 'Enregistrer ma carte',
    defaultPath: path.join(app.getPath('pictures'), fileName || 'Pulse-carte.png'),
    filters: [{ name: 'Image PNG', extensions: ['png'] }]
  });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, lastCard.toPNG());
  shell.showItemInFolder(r.filePath);
  return r.filePath;
});

// ---------- Plein écran (mode manette) ----------
ipcMain.handle('window:fullscreen', (_e, on) => { if (win) win.setFullScreen(!!on); });

// ---------- Actus (via Steam) ----------
const newsCache = new Map();

function cleanNews(text) {
  return String(text || '')
    .replace(/\{STEAM_CLAN_IMAGE\}\S*/g, ' ')
    .replace(/\[img\][\s\S]*?\[\/img\]/gi, ' ')
    .replace(/\[url=[^\]]*\]([\s\S]*?)\[\/url\]/gi, '$1')
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

ipcMain.handle('games:news', async (_e, id) => {
  const data = loadData();
  const g = allGames(data).find(x => x.id === id);
  const appid = g?.appid || data.autoCovers[id];
  if (!appid) return { items: [] };

  const cached = newsCache.get(appid);
  if (cached && Date.now() - cached.at < 30 * 60000) return cached.value;

  try {
    const r = await fetch(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${appid}&count=8&maxlength=500&format=json`);
    const items = ((await r.json()).appnews?.newsitems || []).map(n => ({
      title: cleanNews(n.title),
      url: n.url,
      date: (n.date || 0) * 1000,
      source: n.feedlabel || n.author || 'Steam',
      text: cleanNews(n.contents).slice(0, 280),
      patch: /patch|update|mise à jour|hotfix|changelog|version/i.test(`${n.title} ${(n.tags || []).join(' ')}`)
    })).filter(n => n.title);
    const value = { items };
    newsCache.set(appid, { at: Date.now(), value });
    return value;
  } catch {
    return { items: [], error: "Impossible de charger les actus (pas d'internet ?)." };
  }
});

ipcMain.handle('open:url', (_e, url) => {
  if (/^https:\/\//i.test(String(url))) shell.openExternal(url);
});

// ---------- Stats ----------
ipcMain.handle('stats:get', () => {
  const d = loadData();
  return { daily: d.daily, flags: d.flags, badges: d.badges, customCovers: Object.keys(d.covers).length };
});

ipcMain.handle('flags:set', (_e, key, value) => {
  const data = loadData();
  data.flags[key] = value;
  saveData(data);
});

ipcMain.handle('badges:unlock', (_e, ids) => {
  const data = loadData();
  for (const id of ids) if (!data.badges[id]) data.badges[id] = Date.now();
  saveData(data);
});

ipcMain.handle('titlebar:set', (_e, color, symbolColor) => {
  try { win.setTitleBarOverlay({ color, symbolColor, height: 48 }); } catch {}
  try { win.setBackgroundColor(color); } catch {}
});


// ---------- Gestion des jeux ----------
// Plateformes où Pulse peut ajouter des options de lancement
const OPTS_SOURCES = ['steam', 'manual', 'gog', 'wargaming', 'rockstar'];

ipcMain.handle('pick:file', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choisis le fichier qui lance le jeu',
    filters: [
      { name: 'Jeux, scripts et raccourcis', extensions: ['exe', 'bat', 'cmd', 'ps1', 'lnk', 'url'] },
      { name: 'Tous les fichiers', extensions: ['*'] }
    ],
    properties: ['openFile']
  });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});

ipcMain.handle('pick:folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Dossier « Démarrer dans »', properties: ['openDirectory'] });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});

const cleanOpts = (o = {}) => {
  const out = {};
  if (o.args && String(o.args).trim()) out.args = String(o.args).trim();
  if (o.cwd && String(o.cwd).trim()) out.cwd = String(o.cwd).trim().replace(/^"|"$/g, '');
  if (o.hideConsole) out.hideConsole = true;
  return Object.keys(out).length ? out : null;
};

// Ajout ou modification d'un jeu perso
ipcMain.handle('games:saveCustom', (_e, p) => {
  const data = loadData();
  const exe = String(p.exe || '').trim().replace(/^"|"$/g, '');
  if (!exe || !fs.existsSync(exe)) return { error: 'Fichier introuvable.' };
  const id = p.id || `manual-${Date.now()}`;
  const name = String(p.name || '').trim() || path.basename(exe, path.extname(exe));
  const existing = data.manual.find(g => g.id === id);
  if (existing) { existing.exe = exe; existing.name = name; }
  else data.manual.push({ id, name, exe });
  if (existing && data.names[id]) data.names[id] = name;
  const opts = cleanOpts(p);
  if (opts) data.launchOpts[id] = opts; else delete data.launchOpts[id];
  if (p.cover) data.covers[id] = p.cover;
  saveData(data);
  return { id };
});

// Options de lancement d'un jeu détecté (Steam, GOG...)
ipcMain.handle('games:setLaunchOpts', (_e, id, opts) => {
  const data = loadData();
  const o = cleanOpts(opts);
  if (o) data.launchOpts[id] = o; else delete data.launchOpts[id];
  saveData(data);
});

ipcMain.handle('games:remove', (_e, id) => {
  const data = loadData();
  data.manual = data.manual.filter(g => g.id !== id);
  data.favorites = data.favorites.filter(f => f !== id);
  data.hidden = data.hidden.filter(f => f !== id);
  delete data.covers[id]; delete data.names[id]; delete data.autoCovers[id]; delete data.launchOpts[id]; delete data.heroes[id];
  saveData(data);
});

ipcMain.handle('games:favorite', (_e, id) => {
  const data = loadData();
  data.favorites = data.favorites.includes(id) ? data.favorites.filter(f => f !== id) : [...data.favorites, id];
  saveData(data);
});

ipcMain.handle('games:setStatus', (_e, id, status) => {
  const data = loadData();
  if (status) data.status[id] = status; else delete data.status[id];
  if (status === 'fini') data.flags.finished = Object.values(data.status).filter(s => s === 'fini').length;
  saveData(data);
});

// =====================================================================
// HowLongToBeat : durée de vie des jeux
// (pas d'API officielle : on fait comme leur site, en 3 étapes)
// =====================================================================
const HLTB = 'https://howlongtobeat.com/';
const HLTB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
let hltbPath = null;   // ex. "api/search"
let hltbAuth = null;   // { token, key, val, at }

async function hltbFindPath() {
  if (hltbPath) return hltbPath;
  const headers = { 'User-Agent': HLTB_UA, referer: HLTB };
  try {
    const html = await (await fetch(HLTB, { headers })).text();
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]*\/_next\/static\/chunks\/[^"]+)"/g)].map(x => x[1]);
    for (const src of scripts) {
      const url = src.startsWith('http') ? src : HLTB + src.replace(/^\//, '');
      const js = await (await fetch(url, { headers })).text();
      const found = js.match(/fetch\(\s*["'`]\/api\/([a-zA-Z0-9_\/]+)["'`]\s*,\s*\{[^}]*?method:\s*["']POST["']/);
      if (found) { hltbPath = `api/${found[1].replace(/\/+$/, '')}`; return hltbPath; }
    }
  } catch {}
  hltbPath = 'api/search';
  return hltbPath;
}

async function hltbGetAuth(force = false) {
  if (!force && hltbAuth && Date.now() - hltbAuth.at < 5 * 60000) return hltbAuth;
  const p = await hltbFindPath();
  const r = await fetch(`${HLTB}${p}/init?t=${Date.now()}`, { headers: { 'User-Agent': HLTB_UA, referer: HLTB } });
  if (!r.ok) throw new Error(`init ${r.status}`);
  const j = await r.json();
  const auth = { token: j.token || null, key: null, val: null, at: Date.now() };
  for (const [k, v] of Object.entries(j)) {
    if (k === 'token') continue;
    if (/key/i.test(k)) auth.key = v;
    else if (/val/i.test(k)) auth.val = v;
  }
  hltbAuth = auth;
  return auth;
}

async function hltbSearch(name, retry = true) {
  const p = await hltbFindPath();
  const auth = await hltbGetAuth();
  const payload = {
    searchType: 'games',
    searchTerms: name.split(/\s+/).filter(Boolean),
    searchPage: 1,
    size: 20,
    searchOptions: {
      games: {
        userId: 0, platform: '', sortCategory: 'popular', rangeCategory: 'main',
        rangeTime: { min: 0, max: 0 },
        gameplay: { perspective: '', flow: '', genre: '', difficulty: '' },
        rangeYear: { max: '', min: '' },
        modifier: ''
      },
      users: { sortCategory: 'postcount' },
      lists: { sortCategory: 'follows' },
      filter: '', sort: 0, randomizer: 0
    },
    useCache: true
  };
  const headers = {
    'content-type': 'application/json', accept: '*/*',
    'User-Agent': HLTB_UA, Referer: HLTB, Origin: HLTB
  };
  if (auth.token) headers['x-auth-token'] = auth.token;
  if (auth.key) { headers['x-hp-key'] = auth.key; payload[auth.key] = auth.val; }
  if (auth.val) headers['x-hp-val'] = auth.val;

  const r = await fetch(`${HLTB}${p}`, { method: 'POST', headers, body: JSON.stringify(payload) });
  if ([401, 403, 404].includes(r.status) && retry) {
    hltbAuth = null;
    if (r.status === 404) hltbPath = null;
    return hltbSearch(name, false);
  }
  if (!r.ok) throw new Error(`search ${r.status}`);
  return (await r.json()).data || [];
}

const cleanTitle = (s) => String(s).replace(/[™®©]/g, '')
  .replace(/\b(game of the year|goty|definitive|deluxe|ultimate|complete|enhanced|remastered|director'?s cut|standard|gold|premium)\b( edition)?/gi, '')
  .replace(/\s+edition\b/gi, '').replace(/[:\-–]+\s*$/, '').replace(/\s+/g, ' ').trim();

async function hltbLookup(name) {
  const title = cleanTitle(name) || name;
  const results = await hltbSearch(title);
  if (!results.length) return null;
  const n = normalize(title);
  const best = results.find(x => normalize(x.game_name) === n)
    || results.find(x => normalize(x.game_alias || '').split(/\s*,\s*/).includes(n))
    || results.find(x => normalize(x.game_name).startsWith(n) || n.startsWith(normalize(x.game_name)))
    || results[0];
  const h = (sec) => (sec > 0 ? Math.round((sec / 3600) * 10) / 10 : 0);
  return {
    hltbId: best.game_id,
    name: best.game_name,
    main: h(best.comp_main),
    plus: h(best.comp_plus),
    full: h(best.comp_100)
  };
}

ipcMain.handle('hltb:fetch', async (_e, items) => {
  const data = loadData();
  let done = 0;
  let failed = false;
  for (const { id, name } of items) {
    if (id in data.hltb) continue;
    try {
      data.hltb[id] = await hltbLookup(name);
      done++;
      await new Promise(res => setTimeout(res, 350)); // gentil avec leur serveur
    } catch {
      failed = true;
      break;
    }
  }
  saveData(data);
  return { done, failed };
});

ipcMain.handle('hltb:retry', (_e, id) => {
  const data = loadData();
  delete data.hltb[id];
  saveData(data);
});

ipcMain.handle('games:hide', (_e, id) => {
  const data = loadData();
  data.hidden = data.hidden.includes(id) ? data.hidden.filter(f => f !== id) : [...data.hidden, id];
  saveData(data);
});

ipcMain.handle('games:rename', (_e, id, name) => {
  const data = loadData();
  const clean = String(name || '').trim();
  if (clean) data.names[id] = clean; else delete data.names[id];
  delete data.autoCovers[id]; // nouveau nom = on retente une jaquette
  saveData(data);
});

ipcMain.handle('games:cover', async (_e, id) => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choisis une jaquette (format portrait conseillé)',
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths[0]) return false;
  const data = loadData();
  data.covers[id] = pathToFileURL(r.filePaths[0]).href;
  saveData(data);
  return true;
});

ipcMain.handle('games:hero', async (_e, id) => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choisis une image de fond (format paysage conseillé, ex. 1920×620)',
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
    properties: ['openFile']
  });
  if (r.canceled || !r.filePaths[0]) return false;
  const data = loadData();
  data.heroes[id] = pathToFileURL(r.filePaths[0]).href;
  saveData(data);
  return true;
});

// Revenir à l'image d'origine (kind = 'cover' ou 'hero')
ipcMain.handle('games:resetArt', (_e, id, kind) => {
  const data = loadData();
  if (kind === 'cover') delete data.covers[id];
  if (kind === 'hero') delete data.heroes[id];
  saveData(data);
});

ipcMain.handle('games:openFolder', async (_e, id) => {
  const g = allGames(loadData()).find(x => x.id === id);
  if (g && g.folder && fs.existsSync(g.folder)) return shell.openPath(g.folder);
  return 'Dossier introuvable.';
});

// ---------- Lancement ----------
function runDetached(file, args = [], cwd) {
  const child = spawn(file, args, { cwd: cwd || path.dirname(file), detached: true, stdio: 'ignore' });
  child.on('error', () => shell.openPath(file)); // ex. jeu qui demande les droits admin
  child.unref();
}

const splitArgs = (s) => (String(s || '').match(/"[^"]*"|\S+/g) || []).map(a => a.replace(/^"|"$/g, ''));

// Lance n'importe quel fichier avec ses options : .exe, scripts .bat/.cmd/.ps1, raccourcis
async function runWithOptions(file, opts = {}, extraArgs = '') {
  const ext = path.extname(file).toLowerCase();
  const cwd = opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : path.dirname(file);
  const argStr = [extraArgs, opts.args].filter(Boolean).join(' ').trim();
  const hide = !!opts.hideConsole;

  if (ext === '.bat' || ext === '.cmd') {
    // Même chose que « cmd.exe /c "script.cmd" » dans Steam
    const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${file}"${argStr ? ` ${argStr}` : ''}"`], {
      cwd, detached: true, stdio: 'ignore', windowsHide: hide, windowsVerbatimArguments: true
    });
    child.on('error', () => {});
    child.unref();
    return null;
  }
  if (ext === '.ps1') {
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...(hide ? ['-WindowStyle', 'Hidden'] : []), '-File', file, ...splitArgs(argStr)], {
      cwd, detached: true, stdio: 'ignore', windowsHide: hide
    });
    child.on('error', () => {});
    child.unref();
    return null;
  }
  if (ext === '.exe') {
    const child = spawn(file, splitArgs(argStr), { cwd, detached: true, stdio: 'ignore', windowsHide: hide });
    child.on('error', () => shell.openPath(file)); // ex. jeu qui demande les droits admin
    child.unref();
    return null;
  }
  // .lnk, .url et le reste : Windows s'en occupe (les options ne s'appliquent pas)
  const err = await shell.openPath(file);
  return err || null;
}

async function launchGame(id, opts = {}) {
  const data = loadData();
  const g = allGames(data).find(x => x.id === id);
  if (!g) return { error: 'Jeu introuvable, essaie de rescanner.' };

  data.lastPlayed[id] = Date.now();
  data.flags.launches = (data.flags.launches || 0) + 1;
  const hour = new Date().getHours();
  if (hour >= 0 && hour < 5) data.flags.nightOwl = true;
  if (opts.fromWheel) data.flags.wheelLaunch = true;
  saveData(data);
  updateTray();
  if (opts.fromTray && win && !win.isDestroyed()) win.webContents.send('games:changed');

  const done = () => { if (data.settings.minimizeOnLaunch) win.minimize(); };

  try {
    switch (g.source) {
      case 'steam': {
        const o = data.launchOpts[id];
        // Avec des options : steam://run/<appid>//<options>/ (comme les « Options de lancement » de Steam)
        await shell.openExternal(o && o.args
          ? `steam://run/${g.appid}//${encodeURIComponent(o.args)}/`
          : `steam://rungameid/${g.appid}`);
        return done();
      }
      case 'epic':
        await shell.openExternal(g.launchUri);
        return done();
      case 'xbox':
        spawn('explorer.exe', [`shell:AppsFolder\\${g.aumid}`], { detached: true, stdio: 'ignore' }).unref();
        return done();
      case 'ubisoft':
        await shell.openExternal(`uplay://launch/${g.ubiId}/0`);
        return done();
      case 'ea':
        await shell.openExternal(`origin2://game/launch?offerIds=${g.eaIds.map(encodeURIComponent).join(',')}&autoDownload=1`);
        return done();
      case 'battlenet':
        await shell.openExternal(g.bnetCode ? `battlenet://${g.bnetCode}` : 'battlenet://');
        return done();
      case 'rockstar': {
        // Les jeux Rockstar ont souvent un "PlayXXX.exe" qui passe par le Rockstar Launcher
        let play = null;
        try { play = fs.readdirSync(g.folder).find(f => /^play.*\.exe$/i.test(f)); } catch {}
        if (play) await runWithOptions(path.join(g.folder, play), data.launchOpts[id] || {});
        else if (g.launcher && fs.existsSync(g.launcher)) runDetached(g.launcher, [`-minmodeApp=${g.titleId}`]);
        else return { error: 'Rockstar Games Launcher introuvable.' };
        return done();
      }
      case 'riot': {
        let client = g.riotClient;
        if (!client || !fs.existsSync(client)) client = 'C:\\Riot Games\\Riot Client\\RiotClientServices.exe';
        if (!fs.existsSync(client)) return { error: 'Riot Client introuvable : réinstalle-le ou relance le jeu depuis Riot.' };
        runDetached(client, [`--launch-product=${g.riotProduct}`, `--launch-patchline=${g.riotPatchline}`]);
        return done();
      }
      case 'wargaming':
        if (!g.exe || !fs.existsSync(g.exe)) return { error: 'Jeu Wargaming introuvable : ouvre-le une fois depuis le Game Center.' };
        await runWithOptions(g.exe, data.launchOpts[id] || {});
        return done();
      case 'rsi':
        // Star Citizen demande de passer par le RSI Launcher (connexion au compte)
        if (g.launcher && fs.existsSync(g.launcher)) runDetached(g.launcher);
        else return { error: 'RSI Launcher introuvable : réinstalle-le depuis robertsspaceindustries.com.' };
        return done();
      case 'gog': {
        if (!fs.existsSync(g.exe)) return { error: 'Le fichier du jeu est introuvable.' };
        const o = data.launchOpts[id] || {};
        await runWithOptions(g.exe, { ...o, cwd: o.cwd || g.workDir }, g.args || '');
        return done();
      }
      default: {
        // Jeu ajouté à la main
        if (!fs.existsSync(g.exe)) return { error: 'Le fichier du jeu est introuvable (déplacé ou supprimé ?).' };
        const err = await runWithOptions(g.exe, data.launchOpts[id] || {});
        if (err) return { error: err };
        return done();
      }
    }
  } catch (e) {
    return { error: `Impossible de lancer le jeu (${g.source}). Le launcher de cette plateforme est-il installé ?` };
  }
}

ipcMain.handle('games:launch', (_e, id, opts = {}) => launchGame(id, opts));

// ---------- Paramètres ----------
ipcMain.handle('settings:get', () => ({
  ...loadData().settings,
  openAtLogin: app.getLoginItemSettings().openAtLogin,
  version: app.getVersion()
}));

ipcMain.handle('settings:set', (_e, key, value) => {
  if (key === 'openAtLogin') return app.setLoginItemSettings({ openAtLogin: !!value });
  const data = loadData();
  data.settings[key] = value;
  if (key === 'sgdbKey') {
    // nouvelle clé : on retente les jeux sans jaquette
    for (const id of Object.keys(data.gridArt)) if (!data.gridArt[id]) delete data.gridArt[id];
  }
  saveData(data);
  if (key === 'steamId') wishCache = null;

});
