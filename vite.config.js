import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build:single` → dist/single/index.html（JS/CSS/Worker をすべてインライン化した1ファイル。iPhone で単体動作）
// base:
//  - 既定は './'（相対パス。ローカル・file://・単一HTMLで動作）
//  - GitHub Pages（https://<user>.github.io/<repo>/）へは、ワークフローが BASE_PATH=/<repo>/ を渡してビルドする
//  - 単一HTMLビルド（--mode single）は常に './'
export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  const base = single ? './' : process.env.BASE_PATH || './';
  return {
    base,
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
