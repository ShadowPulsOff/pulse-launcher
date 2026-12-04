// Pont sécurisé entre l'interface (src/) et main.js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  list: (rescan) => ipcRenderer.invoke('games:list', rescan),
  findCovers: (items) => ipcRenderer.invoke('games:findCovers', items),
  add: () => ipcRenderer.invoke('games:add'),
  remove: (id) => ipcRenderer.invoke('games:remove', id),
  launch: (id, opts) => ipcRenderer.invoke('games:launch', id, opts),
  toggleFavorite: (id) => ipcRenderer.invoke('games:favorite', id),
  toggleHidden: (id) => ipcRenderer.invoke('games:hide', id),
  rename: (id, name) => ipcRenderer.invoke('games:rename', id, name),
  setCover: (id) => ipcRenderer.invoke('games:cover', id),
  openFolder: (id) => ipcRenderer.invoke('games:openFolder', id),
  news: (id) => ipcRenderer.invoke('games:news', id),
  openUrl: (url) => ipcRenderer.invoke('open:url', url),
  stats: () => ipcRenderer.invoke('stats:get'),
  setFlag: (key, value) => ipcRenderer.invoke('flags:set', key, value),
  unlockBadges: (ids) => ipcRenderer.invoke('badges:unlock', ids),
  setTitleBar: (color, symbolColor) => ipcRenderer.invoke('titlebar:set', color, symbolColor),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value),
  onChanged: (cb) => ipcRenderer.on('games:changed', cb),
  getUpdate: () => ipcRenderer.invoke('update:get'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdate: (cb) => ipcRenderer.on('update:status', (_e, s) => cb(s)),
  epicFree: () => ipcRenderer.invoke('epic:free'),
  steamDeals: (force) => ipcRenderer.invoke('steam:deals', force),
  setFullscreen: (on) => ipcRenderer.invoke('window:fullscreen', on),
  onBigPicture: (cb) => ipcRenderer.on('bigpicture:open', cb)
});
