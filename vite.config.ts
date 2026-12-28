import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

/** The libraries that are part of the published page. */
const LIBRARIES = ['trystero', '@trystero-p2p/nostr', '@trystero-p2p/core', '@noble/secp256k1']

export default defineConfig({
  base: './',
  define: { __VERSION__: JSON.stringify(execSync('git log -1 --format="%cs %h"').toString().trim()) },
  build: { target: 'es2022', rolldownOptions: { input: ['index.html', 'bot.html'] } },
  plugins: [{
    name: 'licenses',
    generateBundle() {
      const source = LIBRARIES.map(name => `${name}\n\n${readFileSync(`node_modules/${name}/LICENSE`, 'utf8')}`).join('\n\n----\n\n')
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source })
    }
  }]
})
