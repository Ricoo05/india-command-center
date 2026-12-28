import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteStaticCopy } from 'vite-plugin-static-copy';
export default defineConfig({
  // Reports and launch scripts are not frontend source. On Windows, watching a
  // PowerShell launcher while it is copied can raise EBUSY and stop the preview.
  server: { watch: { ignored: ['**/*.ps1', '**/docs/**', '**/tests/**', '**/scripts/**', '**/data/**', '**/test-results/**', '**/playwright-report/**'] } },
  plugins: [react(), viteStaticCopy({ targets: ['Workers', 'Assets', 'Widgets', 'ThirdParty'].map(folder => ({ src: `node_modules/cesium/Build/Cesium/${folder}`, dest: 'cesium' })) })],
  define: { CESIUM_BASE_URL: JSON.stringify('/cesium/') },
  // Keep hashed assets available to tabs that are open during a local rebuild.
  build: { emptyOutDir:false, chunkSizeWarningLimit: 1500, rollupOptions: { output: { manualChunks: { cesium: ['cesium'] } } } },
});
