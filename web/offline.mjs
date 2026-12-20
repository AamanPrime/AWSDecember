import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const files = readdirSync('dist', { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name !== 'sw.js')
  .map((f) => `${f.parentPath}/${f.name}`.slice(4))
  .sort()
const hash = createHash('sha256')
const worker = readFileSync('worker.js', 'utf8')
hash.update(worker)
for (const file of files) hash.update(file).update(readFileSync('dist' + file))
writeFileSync(
  'dist/sw.js',
  `const version="panaah-${hash.digest('hex')}", files=${JSON.stringify(files)};\n` + worker,
)
