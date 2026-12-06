import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import { loadEnv } from 'vite';

// The account for the Mac app (step 3): the same project and publishable key as the web app (.env.local).
const env = loadEnv('production', __dirname, 'VITE_SUPABASE_');
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {
    define: { __AMZ_CLOUD_URL__: JSON.stringify(env.VITE_SUPABASE_URL ?? ''), __AMZ_CLOUD_KEY__: JSON.stringify(env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '') },
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } } } },
  preload: { build: { rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts') } } } },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    base: './',
    plugins: [react()],
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } } },
  },
});
