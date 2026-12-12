// This command prepares an owner's private settings. It never contacts a provider.
import { randomBytes } from 'node:crypto'
import { closeSync, constants, fchmodSync, fstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { homedir } from 'node:os'
import { join, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const secret = () => randomBytes(32).toString('hex')
const app = 'sastra'
const targets = { app: [3000, 'BETTER_AUTH_URL'] }
const inputs = [
  'INITIAL_ADMIN_EMAIL',
  'SMTP_HOST',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM',
  'R2_ENDPOINT',
  'R2_BUCKET',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
]
const compose = 'compose.coolify.yaml'
function prepare() {
  const check = process.argv.includes('--check')
  const args = process.argv.slice(2).filter((v) => v !== '--json' && v !== '--check')
  const domain = args[0]?.toLowerCase()
  if (
    args.length !== 1 ||
    domain.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)
  )
    throw Error('Use node setup/host.mjs press.example.org with a hostname only.')
  if (process.platform === 'win32') throw Error('Run in a private Linux home or on macOS.')
  const origin = 'https://' + domain
  const settings = {
    BETTER_AUTH_URL: origin,
    POSTGRES_PASSWORD: secret(),
    BETTER_AUTH_SECRET: secret(),
    AUTH_PROVISIONING_SECRET: secret(),
    CRON_SECRET: secret(),
    APP_ENCRYPTION_KEY: secret(),
    INITIAL_ADMIN_TOKEN: secret(),
    SMTP_PORT: '587',
    ENABLE_INITIAL_ADMIN_BOOTSTRAP: 'true',
  }
  const directory = join(homedir(), '.config', 'gathered-type', app, domain)
  const root = fileURLToPath(new URL('../', import.meta.url))
  const location = relative(root, directory)
  if (!isAbsolute(location) && !location.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')))
    throw Error('Use a home directory outside this checkout.')
  const file = join(directory, 'production.env')
  if (check) {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    let current
    try {
      const info = fstatSync(fd)
      if (!info.isFile() || info.mode & 0o077) throw Error('Use a private regular file with mode 600.')
      try {
        current = parseEnv(readFileSync(fd, 'utf8'))
      } catch {
        throw Error('Check the format of production.env privately.')
      }
    } finally {
      closeSync(fd)
    }
    const missing = [...inputs, ...Object.keys(settings)].filter((k) => !current[k]?.trim())
    if (missing.length) throw Error('Complete first-use settings: ' + missing.join(', '))
    for (const [, key] of Object.values(targets)) {
      let u
      try {
        u = new URL(current[key])
      } catch {
        throw Error('Check ' + key)
      }
      if (u.protocol !== 'https:' || u.origin !== current[key])
        throw Error('Use an HTTPS origin with no path or credentials for ' + key)
    }
    if (current[Object.values(targets)[0][1]] !== origin)
      throw Error('The primary URL must match the hostname.')
    if (current.POSTGRES_PASSWORD && !/^[A-Za-z0-9_-]{24,}$/.test(current.POSTGRES_PASSWORD))
      throw Error('Use a URL-safe database password of at least 24 characters.')
    return {
      event: 'checked',
      message:
        'Required first-use fields are present. Provider accounts and DNS still need verification.',
    }
  }
  process.umask(0o077)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const dir = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  try {
    fchmodSync(dir, 0o700)
  } finally {
    closeSync(dir)
  }
  const lines = Object.entries(settings).map(([k, v]) => k + '=' + v)
  const body = [...lines, ...inputs.map((name) => name + '='), ''].join('\n')
  writeFileSync(file, body, { mode: 0o600, flag: 'wx' })
  const routes = Object.entries(targets).map(([service, [port, key]]) => ({
    service,
    port,
    origin: settings[key],
  }))
  const message = [
    'Created ' + file,
    'Keep it private. Enter these fields before launch: ' + (inputs.join(', ') || 'none'),
    'Coolify Docker Compose file: /' + compose,
    ...routes.map((r) => r.service + ' → ' + r.origin + ' (internal port ' + r.port + ')'),
    'Follow setup/README.md before enabling public access.',
  ].join('\n')
  return { event: 'prepared', file, inputs, compose, routes, message }
}
let result
try {
  result = prepare()
} catch (e) {
  process.exitCode = 1
  result = {
    event: 'error',
    message:
      e.code === 'EEXIST'
        ? 'Settings already exist. Reuse the original private file. No changes made.'
        : e.code
          ? 'Could not access private settings. Check your home directory.'
          : e.message,
  }
}
console.log(process.argv.includes('--json') ? JSON.stringify(result) : result.message)
