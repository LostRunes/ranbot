const { contextBridge, ipcRenderer } = require('electron');
const send = (channel) => (value) => ipcRenderer.send(channel, value);
contextBridge.exposeInMainWorld('ranbot', {
  audio: send('audio'),
  answer: send('answer'),
  typing: send('typing'),
  command: send('command'),
  mic: send('mic'),
  stopStart: send('stop-start'),
  transcript: send('transcript'),
  areas: send('areas'),
  drag: send('drag'),
  problem: send('problem'),
  onUi: (fn) => ipcRenderer.on('ui', (_e, m) => fn(m)),
});
