import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('amz', {
  call: (method: string, args: unknown[]) => ipcRenderer.invoke('api', method, args),
  platform: process.platform,
});
