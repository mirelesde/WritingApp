import { defineConfig } from 'electron-vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

// The main and preload builds leave npm dependencies as runtime requires.
// @inkwright/core ships TypeScript source, so it has to be bundled instead.
const externalizeDeps = { exclude: ['@inkwright/core'] }

export default defineConfig({
  main: { build: { externalizeDeps } },
  preload: { build: { externalizeDeps } },
  renderer: {
    plugins: [svelte()]
  }
})
