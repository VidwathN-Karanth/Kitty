const { contextBridge, ipcRenderer, webUtils } = require('electron')

const on = (channel) => (cb) => { const h = (_e, v) => cb(v); ipcRenderer.on(channel, h); return () => ipcRenderer.removeListener(channel, h) }
const send = (channel) => (...a) => ipcRenderer.send(channel, ...a)
const call = (channel) => (...a) => ipcRenderer.invoke(channel, ...a)

// Dropped files: resolve real paths here (File objects can't cross the bridge), then hand them to the main process.
document.addEventListener('dragover', (e) => e.preventDefault())
document.addEventListener('drop', (e) => {
  e.preventDefault()
  const paths = [...(e.dataTransfer?.files ?? [])].map((f) => webUtils.getPathForFile(f)).filter(Boolean)
  // dropped on the Convert page: those files are to convert; anywhere else they go to the file tray
  const zone = e.target instanceof Element ? e.target.closest('[data-drop]')?.getAttribute('data-drop') : null
  if (paths.length) ipcRenderer.send(zone === 'convert' ? 'convert:add' : zone === 'phone' ? 'phone:send' : 'tray:add', paths)
})

contextBridge.exposeInMainWorld('kitty', {
  quit: send('quit'), restart: send('app:restart'), lowPower: call('gpu:soft'),
  glassStart: call('glass:start'), glassStop: send('glass:stop'), onGlassHold: on('glass:hold'), onGlassRestart: on('glass:restart'),
  onReveal: on('reveal'), onUnreveal: on('unreveal'),
  rect: send('rect'), track: send('track'), onCursor: on('cursor'), idle: call('idle'),
  // clipboard + tray
  clips: call('clips:get'), copyClip: send('clips:copy'), clearClips: send('clips:clear'), onClips: on('clips'),
  copyClipImage: send('clips:copyImage'), openClip: send('clips:open'), dragClip: send('clips:drag'), onClipImage: on('clip:image'),
  tray: call('tray:get'), onTray: on('tray'), removeFile: send('tray:remove'), openFile: send('tray:open'), dragFile: send('tray:drag'),
  // media, volume, airplane mode, mic/camera
  media: call('media:get'), onMedia: on('media'), mediaCmd: send('media:cmd'),
  // Claude Code
  claude: call('claude:get'), claudeInstalled: call('claude:installed'), claudeSetInstalled: call('claude:set'),
  onClaude: on('claude'), onClaudeEvent: on('claude:event'),
  usage: call('usage:get'), onUsage: on('usage'), cli: call('cli:check'),
  // chat
  chatAsk: (id, prompt) => ipcRenderer.send('chat:ask', { id, prompt }), onChatChunk: on('chat:chunk'), onChatDone: on('chat:done'),
  // settings
  settings: call('settings:get'), setSettings: call('settings:set'), onSettings: on('settings'), resetSettings: send('settings:reset'),
  resetShortcuts: send('shortcuts:reset'), onShortcutsFailed: on('shortcuts:failed'),
  openSettings: send('settings:open'), onSettingsPage: on('settings:page'),
  // updates, info, misc
  updateStatus: call('update:get'), onUpdate: on('update'), checkUpdate: send('update:check'), installUpdate: send('update:install'),
  info: call('info:get'), onInfo: on('info'), openUrl: send('open:url'),
  canPanels: call('panel:can'), openPanel: send('panel:open'),
  // Linux: tools Kitty uses
  linuxTools: call('linux:tools'), linuxInstall: call('linux:install'),
  // Download
  dl: call('dl:get'), onDl: on('dl'), dlSite: call('dl:site'), dlSetup: send('dl:setup'), dlStart: (url, kind) => ipcRenderer.send('dl:start', { url, kind }),
  dlCancel: send('dl:cancel'), dlClear: send('dl:clear'), dlOpen: send('dl:open'), dlReveal: send('dl:reveal'), clipText: call('clips:text'),
  // Send to phone
  phoneDevices: call('phone:devices'), phoneSend: send('phone:send'), onPhoneStatus: on('phone:status'),
  // Convert
  convert: call('convert:get'), onConvert: on('convert'), convertPick: call('convert:pick'), convertAdd: send('convert:add'), convertRemove: send('convert:remove'),
  convertClear: send('convert:clear'), convertSet: send('convert:set'), convertRun: send('convert:run'), convertOpen: send('convert:open'), convertReveal: send('convert:reveal'),
  // Control Center + Links
  wifiList: call('wifi:list'), wifiJoin: (ssid, password, secure) => ipcRenderer.invoke('wifi:join', { ssid, password, secure }), siteInfo: call('site:info'),
  onGoto: on('goto'), onToggle: (cb) => ipcRenderer.on('toggle', cb), onFold: on('fold'), bump: send('stat:bump'), feed: send('cat:feed'),
  stats: call('stats:get'), onStats: on('stats'),
  isPaused: call('paused:get'), onPaused: on('paused'),
  testRun: send('test:run'), onTest: on('test'),
})
