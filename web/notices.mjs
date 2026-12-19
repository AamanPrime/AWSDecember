import { readFileSync, writeFileSync } from 'node:fs'

// Include the CSS and font notices even when the bundler emits no JS for them.
const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const notices = ['Panaah · Browser dependency notices']
for (const [path, pkg] of Object.entries(packages)) {
  if (!path || (pkg.dev && path !== 'node_modules/tailwindcss')) continue
  const name = path.split('node_modules/').at(-1)
  const filename = name === 'leaflet.markercluster' ? 'MIT-LICENCE.txt' : 'LICENSE'
  const license = readFileSync(`${path}/${filename}`, 'utf8').trim()
  notices.push(`${name} ${pkg.version} (${pkg.license})\n\n${license}`)
}
writeFileSync('src/third-party.txt', notices.join('\n\n' + '='.repeat(72) + '\n\n') + '\n')
