import { cp, mkdir, readdir, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const src = join(root, 'src')
const lib = join(root, 'lib')

await rm(lib, { recursive: true, force: true })
await mkdir(lib, { recursive: true })
await cp(src, lib, { recursive: true })

const files = (await readdir(lib)).filter(file => file.endsWith('.js')).sort()
for (const file of files) {
  execFileSync(process.execPath, ['--check', join(lib, file)], { stdio: 'pipe' })
}
console.log(`built ${lib} (${files.length} modules, syntax checked)`)
