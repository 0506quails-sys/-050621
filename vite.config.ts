import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { defineConfig } from 'vite'
import { version } from './package.json'

export default defineConfig({
  base: './',
  plugins: [{
    name: 'study-pace-offline',
    apply: 'build',
    async writeBundle({ dir = 'dist' }) {
      const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
        .filter(entry => entry.isFile())
        .map(entry => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
        .filter(file => file !== 'sw.js')
        .sort()
      const template = await readFile(new URL('./pwa/sw.js', import.meta.url), 'utf8')
      const digest = createHash('sha256').update(template).update(version)
      const integrity: Record<string, string> = {}
      for (const file of files) {
        integrity[file] = createHash('sha256').update(await readFile(join(dir, file))).digest('hex')
        digest.update(file).update(integrity[file])
      }
      const release = { version, build: digest.digest('hex').slice(0, 20), files: integrity }
      await writeFile(join(dir, 'sw.js'), template.replace('/* RELEASE */ null', JSON.stringify(release)))
    },
  }],
})
