import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'node:child_process'
import path from 'path'
import fs from 'node:fs'

// Short commit hash, so a deployed build can be matched to a commit at a
// glance (shown on the login screen — the SiteGround cache makes "did my
// push land?" otherwise unanswerable). Falls back to the CI-provided SHA,
// then 'dev' for a plain local build with no git.
const buildId = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return process.env.GITHUB_SHA?.slice(0, 7) || 'dev'
  }
})()

// Image decoders and fallback fonts pdf.js fetches by name at run time
// (src/lib/pdfPages.ts). In a versioned folder, as the cache is aggressive.
function pdfjsFiles(): Plugin {
  const root = path.resolve(__dirname, 'node_modules/pdfjs-dist')
  return {
    name: 'pdfjs-files',
    apply: 'build',
    generateBundle() {
      const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
      for (const dir of ['wasm', 'standard_fonts', 'iccs']) {
        for (const file of fs.readdirSync(path.join(root, dir))) {
          if (file.startsWith('quickjs')) continue // PDF scripting: not used
          this.emitFile({ type: 'asset', fileName: `pdfjs-${version}/${dir}/${file}`, source: fs.readFileSync(path.join(root, dir, file)) })
        }
      }
    },
  }
}

export default defineConfig({
  base: '/ratersystem/',
  plugins: [react(), tailwindcss(), pdfjsFiles()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __BUILD_ID__: JSON.stringify(buildId),
  },
})
