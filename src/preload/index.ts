import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('amz', {
  call: (method: string, args: unknown[]) => ipcRenderer.invoke('api', method, args),
  platform: process.platform,
  onEvent: (f: (e: unknown) => void) => { const h = (_: unknown, e: unknown) => f(e); ipcRenderer.on('amz-event', h); return () => { ipcRenderer.removeListener('amz-event', h); }; },
});
