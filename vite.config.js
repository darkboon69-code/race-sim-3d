import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build:single` → dist/single/index.html（JS/CSS/Worker をすべてインライン化した1ファイル。iPhone で単体動作）
export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  return {
    base: './',
    plugins: single ? [viteSingleFile({ removeViteModuleLoader: true })] : [],
    build: single
      ? { outDir: 'dist/single', assetsInlineLimit: 100_000_000, cssCodeSplit: false, chunkSizeWarningLimit: 4096 }
      : { outDir: 'dist/web', chunkSizeWarningLimit: 1024 },
    // file:// で開いた単一HTMLでは blob:null のモジュールWorkerが読み込めないため、クラシック(IIFE)形式で出力する
    worker: { format: 'iife' },
    test: {
      environment: 'node',
      include: ['tests/**/*.test.js'],
    },
  };
});
