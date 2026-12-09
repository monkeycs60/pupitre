import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { installMacLauncher, stageMacBundle } from './mac-install'

export interface ReleaseVersion { sha: string; dirty: boolean; builtAt: string }
interface PromotionOptions {
  json: boolean
  timeoutMinutes: number
  verifyTimeoutSeconds: number
  force: boolean
  skipBuild: boolean
  skipChecks: boolean
  rollback: boolean
  stableOrigin: string
}
interface Health {
  ok: true
  instance: 'stable' | 'dev'
  port: number
  appPid: number
  frontendAt?: string | null
  build?: { sha: string; source: 'build' | 'git' } | null
}
interface Activity { busy: boolean; [key: string]: boolean | number }
interface TerminateProcessGroupOptions { timeoutMs?: number }

const root = join(import.meta.dir, '..')
const installRoot = join(homedir(), '.local/opt/pupitre')
const releasesDir = join(installRoot, 'releases')
const currentLink = join(installRoot, 'current')

export function cleanEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('PUPITRE_')))
}

export function releaseDirectoryName(sha: string, date = new Date()): string {
  const stamp = date.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  return `${sha}-${stamp}`
}

export function parseVersion(raw: string): ReleaseVersion {
  const value: unknown = JSON.parse(raw)
  if (typeof value !== 'object' || value === null) throw new Error('VERSION.json invalide')
  const version = value as Partial<ReleaseVersion>
  if (typeof version.sha !== 'string' || typeof version.dirty !== 'boolean' || typeof version.builtAt !== 'string') {
    throw new Error('VERSION.json invalide')
  }
  return { sha: version.sha, dirty: version.dirty, builtAt: version.builtAt }
}

export function selectRollbackRelease(releases: string[], current: string): string {
  const ordered = [...releases].sort(compareReleaseDates)
  const index = ordered.indexOf(current)
  if (index <= 0) throw new Error('Aucune release précédente disponible')
  return ordered[index - 1]
}

export function releasesToPrune(releases: string[], current: string, keep = 3): string[] {
  const ordered = [...releases].sort(compareReleaseDates)
  const retained = new Set(ordered.slice(-keep))
  retained.add(current)
  return ordered.filter((release) => !retained.has(release))
}

function compareReleaseDates(left: string, right: string): number {
  const timestamp = (value: string) => value.match(/(\d{8}-\d{6})$/)?.[1] ?? ''
  return timestamp(left).localeCompare(timestamp(right)) || left.localeCompare(right)
}

export function parseOptions(args: string[]): PromotionOptions {
  const valueAfter = (flag: string) => {
    const index = args.indexOf(flag)
    return index < 0 ? undefined : args[index + 1]
  }
  const timeout = Number(valueAfter('--timeout') ?? '30')
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error('--timeout doit être un nombre positif')
  const verifyTimeout = Number(valueAfter('--verify-timeout') ?? '120')
  if (!Number.isFinite(verifyTimeout) || verifyTimeout <= 0) throw new Error('--verify-timeout doit être un nombre positif de secondes')
  return {
    json: args.includes('--json'),
    timeoutMinutes: timeout,
    verifyTimeoutSeconds: verifyTimeout,
    force: args.includes('--force'),
    skipBuild: args.includes('--skip-build'),
    skipChecks: args.includes('--skip-checks'),
    rollback: args.includes('--rollback'),
    stableOrigin: valueAfter('--stable-origin') ?? 'http://127.0.0.1:4820',
  }
}

export function reporter(json: boolean) {
  return (step: string, status: 'running' | 'done' | 'failed', message: string, extra = {}) => {
    const event = { step, status, message, at: new Date().toISOString(), ...extra }
    console.log(json ? JSON.stringify(event) : `[${step}] ${message}`)
  }
}

function gitOutput(...args: string[]): string {
  const result = Bun.spawnSync(['git', ...args], { cwd: root })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString().trim())
  return result.stdout.toString().trim()
}

async function fetchJson<T>(url: string, timeout = 5_000): Promise<T | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeout) })
    if (!response.ok) return null
    return await response.json() as T
  } catch {
    return null
  }
}

async function runCommand(command: string[], step: string, cwd = root): Promise<void> {
  const child = Bun.spawn(command, { cwd, stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' })
  const code = await child.exited
  if (code !== 0) throw new Error(`${step} a échoué (${code})`)
}

function availableReleases(): string[] {
  if (!existsSync(releasesDir)) return []
  return readdirSync(releasesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

function currentReleaseName(): string | null {
  if (!existsSync(currentLink)) return null
  try {
    return basename(realpathSync(currentLink))
  } catch {
    return basename(readlinkSync(currentLink))
  }
}

export function releaseExecutable(release: string, platform = process.platform): string {
  return platform === 'darwin' ? join(release, 'Pupitre.app', 'Contents', 'MacOS', 'app') : join(release, 'app')
}

function stageRelease(version: ReleaseVersion): string {
  const release = join(releasesDir, releaseDirectoryName(version.sha))
  mkdirSync(release, { recursive: false })
  if (process.platform === 'darwin') {
    const bundle = join(root, 'src-tauri/target/release/bundle/macos/Pupitre.app')
    stageMacBundle(bundle, release)
    writeFileSync(join(release, 'VERSION.json'), `${JSON.stringify(version, null, 2)}\n`)
    return release
  }
  const appSource = join(root, 'src-tauri', 'target', 'release', 'app')
  const sidecarSource = readdirSync(join(root, 'src-tauri', 'binaries'))
    .find((name) => name.startsWith('pupitre-sidecar-'))
  const webSource = join(root, 'ui', 'dist')
  if (!existsSync(appSource) || !sidecarSource || !existsSync(join(webSource, 'index.html'))) {
    throw new Error('Artefacts de release introuvables')
  }
  copyFileSync(appSource, join(release, 'app'))
  copyFileSync(join(root, 'src-tauri', 'binaries', sidecarSource), join(release, 'pupitre-sidecar'))
  cpSync(webSource, join(release, 'web'), { recursive: true })
  chmodSync(join(release, 'app'), 0o755)
  chmodSync(join(release, 'pupitre-sidecar'), 0o755)
  writeFileSync(join(release, 'VERSION.json'), `${JSON.stringify(version, null, 2)}\n`)
  return release
}

async function drainStable(
  options: PromotionOptions,
  report: ReturnType<typeof reporter>,
): Promise<boolean> {
  const currentHealth = await fetchJson<Health>(`${options.stableOrigin}/api/health`)
  if (!currentHealth) {
    report('drain', 'done', 'instance stable non lancée')
    return false
  }
  if (!validStableHealth(currentHealth, options.stableOrigin)) {
    throw new Error('Le port stable ne présente pas une instance stable valide.')
  }
  if (options.force) {
    report('drain', 'done', 'attente ignorée (--force)')
    return true
  }
  const deadline = Date.now() + options.timeoutMinutes * 60_000
  let previous = ''
  let consecutiveFailures = 0
  while (Date.now() < deadline) {
    const activity = await fetchJson<Activity>(`${options.stableOrigin}/api/activity`, 15_000)
    if (!activity) {
      consecutiveFailures += 1
      if (consecutiveFailures >= 6) throw new Error('activité de la stable inaccessible pendant le drain')
      await Bun.sleep(2_000)
      continue
    }
    consecutiveFailures = 0
    if (!activity.busy) {
      report('drain', 'done', 'instance stable inactive')
      return true
    }
    const serialized = JSON.stringify(activity)
    if (serialized !== previous) {
      report('drain', 'running', 'activité en cours dans la stable', { activity })
      previous = serialized
    }
    await Bun.sleep(2_000)
  }
  throw new Error(`la stable est encore active après ${options.timeoutMinutes} min`)
}

function validStableHealth(health: Health | null, origin: string): health is Health {
  const expectedPort = Number(new URL(origin).port || (origin.startsWith('https:') ? 443 : 80))
  return health?.ok === true && health.instance === 'stable' && health.port === expectedPort
}

function processGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    // Une application lancée par Finder n'est pas forcément leader de groupe.
    // Attendre aussi le PID évite de relancer avant sa fermeture effective.
    try { process.kill(pid, 0); return true } catch { return false }
  }
}

export async function terminateProcessGroup(
  pid: number,
  options: TerminateProcessGroupOptions = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 15_000
  try { process.kill(-pid, 'SIGTERM') } catch {
    try { process.kill(pid, 'SIGTERM') } catch {}
  }

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!processGroupAlive(pid)) return
    await Bun.sleep(50)
  }

  try { process.kill(-pid, 'SIGKILL') } catch {
    try { process.kill(pid, 'SIGKILL') } catch {}
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!processGroupAlive(pid)) return
    await Bun.sleep(50)
  }
  throw new Error('Le groupe de processus de la stable ne s’est pas arrêté après SIGKILL.')
}

async function stopStable(origin: string, required: boolean, force = false): Promise<void> {
  const health = await fetchJson<Health>(`${origin}/api/health`)
  if (!health) {
    if (required) throw new Error('La santé de la stable est inaccessible avant la bascule.')
    return
  }
  if (!validStableHealth(health, origin)) throw new Error('Le processus sur le port stable n’est pas une instance stable valide.')
  if (!force) {
    const activity = await fetchJson<Activity>(`${origin}/api/activity`, 15_000)
    if (!activity) throw new Error('L’activité de la stable est inaccessible juste avant son arrêt.')
    if (activity.busy) throw new Error('La stable a repris une activité avant son arrêt ; promotion annulée.')
  }
  if (!Number.isInteger(health.appPid) || health.appPid <= 1) {
    throw new Error('La stable doit être fermée manuellement : son appPid est indisponible.')
  }
  await terminateProcessGroup(health.appPid)
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!(await fetchJson<Health>(`${origin}/api/health`))) return
    await Bun.sleep(250)
  }
  throw new Error('Le sidecar stable répond encore après l’arrêt de son groupe de processus.')
}

function activateRelease(release: string): void {
  mkdirSync(installRoot, { recursive: true })
  const temporary = `${currentLink}.tmp`
  rmSync(temporary, { force: true })
  symlinkSync(release, temporary)
  renameSync(temporary, currentLink)
}

function writeDesktopFile(): void {
  if (process.platform === 'darwin') {
    installMacLauncher(join(homedir(), 'Applications'), currentLink)
    return
  }
  const applications = join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local/share'), 'applications')
  mkdirSync(applications, { recursive: true })
  copyFileSync(join(root, 'src-tauri', 'icons', 'icon.png'), join(installRoot, 'icon.png'))
  writeFileSync(join(applications, 'fr.clementserizay.pupitre.desktop'), `[Desktop Entry]
Type=Application
Name=Pupitre
Exec=${join(currentLink, 'app')}
Icon=${join(installRoot, 'icon.png')}
Terminal=false
Categories=Development;
StartupNotify=true
StartupWMClass=fr.clementserizay.pupitre
X-GNOME-WMClass=fr.clementserizay.pupitre
`)
}

function launchStable(): number {
  const log = Bun.file(join(installRoot, 'stable.log'))
  // Tauri refuse de résoudre ses sidecars depuis un exécutable lancé par un
  // lien symbolique sur macOS : la fenêtre s'ouvre alors sans backend.
  const child = Bun.spawn([realpathSync(releaseExecutable(currentLink))], {
    cwd: installRoot,
    env: cleanEnv(process.env),
    detached: true,
    stdin: 'ignore',
    stdout: log,
    stderr: log,
  })
  child.unref()
  return child.pid
}

/// Un sidecar sain ne prouve rien de la fenêtre : une release dont le bundle
/// ne s'exécute pas répond `/api/health` sur le bon SHA derrière un écran noir.
/// `frontendAt` n'est daté que lorsque la webview a atteint son premier appel,
/// donc lorsqu'elle a rendu quelque chose.
/// Rend le délai de démarrage, en secondes : le sidecar qui répond, puis la
/// fenêtre qui appelle.
async function verifyStable(origin: string, sha: string, timeoutSeconds: number): Promise<{ sidecar: number; window: number }> {
  const started = Date.now()
  const deadline = started + timeoutSeconds * 1_000
  const elapsed = () => Math.round((Date.now() - started) / 1_000)
  let sidecarReady: number | null = null
  while (Date.now() < deadline) {
    const health = await fetchJson<Health>(`${origin}/api/health`)
    if (health?.build?.sha === sha && health.build.source === 'build') {
      sidecarReady ??= elapsed()
      // Champ absent : sidecar antérieur à `frontendAt`, cas d'un rollback vers
      // une release plus ancienne. `null` signale au contraire une fenêtre qui
      // n'a jamais appelé.
      if (!('frontendAt' in health) || typeof health.frontendAt === 'string') {
        return { sidecar: sidecarReady, window: elapsed() }
      }
    }
    await Bun.sleep(1_000)
  }
  throw new Error(sidecarReady !== null
    ? `la stable répond sur ${sha} depuis ${sidecarReady} s mais sa fenêtre reste vide après ${timeoutSeconds} s`
    : `la stable ne répond pas avec le build ${sha} après ${timeoutSeconds} s (une migration longue au premier démarrage ? --verify-timeout pour attendre plus)`)
}

function startupSummary(startup: { sidecar: number; window: number }): string {
  return `sidecar prêt en ${startup.sidecar} s, fenêtre en ${startup.window} s`
}

export function failureCaptureDir(sha: string, date = new Date()): string {
  return join(installRoot, 'promote-failures', releaseDirectoryName(sha, date))
}

export function screenshotCommand(platform: NodeJS.Platform, file: string): string[] | null {
  if (platform === 'darwin') return ['screencapture', '-x', file]
  if (platform === 'linux') return ['spectacle', '--background', '--nonotify', '--fullscreen', '--output', file]
  return null
}

export function connectionsCommand(platform: NodeJS.Platform, port: string): string[] {
  return platform === 'darwin'
    ? ['lsof', '-nP', `-iTCP:${port}`]
    : ['ss', '-tanp', `( sport = :${port} or dport = :${port} )`]
}

function commandOutput(command: string[]): string {
  try {
    const result = Bun.spawnSync(command, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    return `$ ${command.join(' ')}\n${result.stdout.toString()}${result.stderr.toString()}`.trimEnd()
  } catch (error) {
    return `$ ${command.join(' ')}\n${error instanceof Error ? error.message : String(error)}`
  }
}

async function takeScreenshot(file: string): Promise<boolean> {
  const command = screenshotCommand(process.platform, file)
  if (!command) return false
  try {
    const child = Bun.spawn(command, { env: cleanEnv(process.env), stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    const timer = setTimeout(() => child.kill(), 15_000)
    await child.exited
    clearTimeout(timer)
  } catch {
    return false
  }
  // spectacle rend la main avant d'avoir fini d'écrire le fichier : attendre une taille stable.
  let previous = -1
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const size = existsSync(file) ? Bun.file(file).size : 0
    if (size > 0 && size === previous) return true
    previous = size
    await Bun.sleep(250)
  }
  return previous > 0
}

export async function captureFailedLaunch(sha: string, origin: string, launchedPid: number | null): Promise<string | null> {
  try {
    const directory = failureCaptureDir(sha)
    mkdirSync(directory, { recursive: true })
    const screenshot = await takeScreenshot(join(directory, 'ecran.png'))
    const health = await fetchJson<Health>(`${origin}/api/health`)
    const port = new URL(origin).port || '80'
    const windowState = launchedPid === null ? 'jamais lancée' : processGroupAlive(launchedPid) ? 'vivante' : 'disparue'
    writeFileSync(join(directory, 'diagnostic.txt'), [
      `promotion refusée : ${sha}, ${new Date().toISOString()}`,
      `capture d'écran : ${screenshot ? 'ecran.png' : 'impossible'}`,
      `fenêtre lancée (pid ${launchedPid ?? '-'}) : ${windowState}`,
      `santé : ${JSON.stringify(health)}`,
      '',
      commandOutput(['pgrep', '-af', 'pupitre|WebKit']),
      '',
      commandOutput(connectionsCommand(process.platform, port)),
      '',
    ].join('\n'))
    return directory
  } catch {
    return null
  }
}

function pruneReleases(current: string): void {
  for (const release of releasesToPrune(availableReleases(), current)) {
    rmSync(join(releasesDir, release), { recursive: true, force: true })
  }
}

/** Sortie gardée pour elle : seule la fin d'un échec remonte, pas des centaines de lignes de tests. */
async function runQuiet(command: string[], step: string, cwd: string): Promise<void> {
  const child = Bun.spawn(command, { cwd, env: cleanEnv(process.env), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (code === 0) return
  const tail = `${stdout}\n${stderr}`.split('\n').filter((line) => line.trim()).slice(-40).join('\n')
  console.error(tail)
  throw new Error(`${step} a échoué (${code})`)
}

export interface PromotionCheck {
  label: string
  command: string[]
  directory: 'sidecar' | 'ui'
  /** Vérifie HEAD dans un worktree propre plutôt que l'arbre qui sera construit. */
  onHead: boolean
}

/**
 * Le build construit l'arbre de travail et en vérifie déjà les types. Les
 * tests en vérifient le comportement. Un arbre modifié n'est pas HEAD : les
 * types de HEAD se vérifient alors à part, sinon un commit cassé passe sous
 * une livraison saine.
 */
export function promotionChecks(dirty: boolean): PromotionCheck[] {
  const checks: PromotionCheck[] = [
    { label: 'tests du sidecar', command: ['bun', 'test'], directory: 'sidecar', onHead: false },
    { label: 'tests de l’interface', command: ['bun', 'test'], directory: 'ui', onHead: false },
  ]
  if (dirty) {
    checks.push(
      { label: 'types du sidecar à HEAD', command: ['bunx', 'tsc', '--noEmit', '-p', '.'], directory: 'sidecar', onHead: true },
      { label: 'types de l’interface à HEAD', command: ['bunx', 'tsc', '-b'], directory: 'ui', onHead: true },
    )
  }
  return checks
}

export async function runPromotionChecks(
  checks: PromotionCheck[],
  report: ReturnType<typeof reporter>,
  ref = 'HEAD',
): Promise<void> {
  let headTree: string | null = null
  try {
    for (const check of checks) {
      if (check.onHead && headTree === null) {
        headTree = mkdtempSync(join(tmpdir(), 'pupitre-promote-head-'))
        gitOutput('worktree', 'add', '--detach', headTree, ref)
        for (const directory of ['', 'sidecar', 'ui']) {
          const modules = join(root, directory, 'node_modules')
          if (existsSync(modules)) symlinkSync(modules, join(headTree, directory, 'node_modules'))
        }
      }
      report('checks', 'running', check.label)
      await runQuiet(check.command, check.label, join(check.onHead ? headTree! : root, check.directory))
    }
  } finally {
    if (headTree !== null) gitOutput('worktree', 'remove', '--force', headTree)
  }
  report('checks', 'done', `${checks.length} vérifications passées`)
}

async function promote(options: PromotionOptions): Promise<void> {
  const report = reporter(options.json)
  if (process.env.PUPITRE_INSTANCE === 'stable') throw new Error('Une promotion ne peut pas partir de la stable.')
  const stableHealth = await fetchJson<Health>(`${options.stableOrigin}/api/health`)
  if (stableHealth && !validStableHealth(stableHealth, options.stableOrigin)) {
    throw new Error('Le port stable ne présente pas une instance stable valide.')
  }

  if (options.rollback) {
    const current = currentReleaseName()
    if (!current) throw new Error('Aucune release courante à restaurer')
    const targetName = selectRollbackRelease(availableReleases(), current)
    const target = join(releasesDir, targetName)
    const version = parseVersion(readFileSync(join(target, 'VERSION.json'), 'utf8'))
    report('drain', 'running', 'attente de la stable avant rollback')
    const stablePresent = await drainStable(options, report)
    report('switch', 'running', `rollback vers ${version.sha}`)
    await stopStable(options.stableOrigin, stablePresent, options.force)
    activateRelease(target)
    let launchedPid: number | null = null
    try {
      report('switch', 'done', `release ${targetName} activée`)
      launchedPid = launchStable()
      report('launch', 'done', 'stable relancée')
      const startup = await verifyStable(options.stableOrigin, version.sha, options.verifyTimeoutSeconds)
      report('verify', 'done', `stable vérifiée sur ${version.sha} (${startupSummary(startup)})`)
    } catch (error) {
      const runningHealth = await fetchJson<Health>(`${options.stableOrigin}/api/health`)
      if (runningHealth) await stopStable(options.stableOrigin, false, true)
      else if (launchedPid !== null) {
        await terminateProcessGroup(launchedPid)
      }
      const previousPath = join(releasesDir, current)
      const previousVersion = parseVersion(readFileSync(join(previousPath, 'VERSION.json'), 'utf8'))
      activateRelease(previousPath)
      launchStable()
      await verifyStable(options.stableOrigin, previousVersion.sha, options.verifyTimeoutSeconds)
      throw new Error(`rollback vers ${version.sha} annulé, stable restaurée : ${error instanceof Error ? error.message : String(error)}`)
    }
    return
  }

  report('preflight', 'running', 'lecture de la version courante')
  const sha = gitOutput('rev-parse', '--short', 'HEAD')
  const dirty = gitOutput('status', '--porcelain').length > 0
  const version = { sha, dirty, builtAt: new Date().toISOString() }
  report('preflight', 'done', `${sha}${dirty ? ' (arbre modifié)' : ''}`, { sha })

  if (options.skipChecks) report('checks', 'done', 'vérifications ignorées (--skip-checks)')
  else await runPromotionChecks(promotionChecks(dirty), report)

  if (!options.skipBuild) {
    report('build', 'running', 'construction des binaires release')
    await runCommand(['bunx', '--bun', 'tauri', 'build', ...(process.platform === 'darwin' ? ['--bundles', 'app'] : ['--no-bundle'])], 'build')
    report('build', 'done', 'binaires construits')
  } else {
    report('build', 'done', 'artefacts existants réutilisés')
  }

  report('stage', 'running', 'installation de la release')
  mkdirSync(releasesDir, { recursive: true })
  const release = stageRelease(version)
  report('stage', 'done', basename(release))
  report('drain', 'running', 'attente de la stable')
  const stablePresent = await drainStable(options, report)
  report('switch', 'running', 'bascule vers la nouvelle release')
  await stopStable(options.stableOrigin, stablePresent, options.force)
  const previousRelease = currentReleaseName()
  activateRelease(release)
  let launchedPid: number | null = null
  try {
    writeDesktopFile()
    report('switch', 'done', `${sha} activé`)
    launchedPid = launchStable()
    report('launch', 'done', 'stable relancée')
    const startup = await verifyStable(options.stableOrigin, sha, options.verifyTimeoutSeconds)
    report('verify', 'done', `stable vérifiée sur ${sha} (${startupSummary(startup)})`)
  } catch (error) {
    if (!previousRelease) {
      rmSync(currentLink, { force: true })
      throw error
    }
    const capture = await captureFailedLaunch(sha, options.stableOrigin, launchedPid)
    report('capture', capture ? 'done' : 'failed', capture ?? 'capture de la fenêtre impossible')
    report('rollback', 'running', `restauration automatique de ${previousRelease}`)
    const runningHealth = await fetchJson<Health>(`${options.stableOrigin}/api/health`)
    if (runningHealth) await stopStable(options.stableOrigin, false, true)
    else if (launchedPid !== null) {
      await terminateProcessGroup(launchedPid)
    }
    const previousPath = join(releasesDir, previousRelease)
    const previousVersion = parseVersion(readFileSync(join(previousPath, 'VERSION.json'), 'utf8'))
    const cause = `${error instanceof Error ? error.message : String(error)}${capture ? ` (capture dans ${capture})` : ''}`
    activateRelease(previousPath)
    launchStable()
    try {
      await verifyStable(options.stableOrigin, previousVersion.sha, options.verifyTimeoutSeconds)
    } catch (restoration) {
      const detail = restoration instanceof Error ? restoration.message : String(restoration)
      throw new Error(`promotion de ${sha} annulée (${cause}), et restauration incertaine : ${detail}`)
    }
    report('rollback', 'done', `stable restaurée sur ${previousVersion.sha}`)
    throw new Error(`promotion de ${sha} annulée, stable restaurée : ${cause}`)
  }
  pruneReleases(basename(release))
  report('prune', 'done', 'trois dernières releases conservées')
}

if (import.meta.main) {
  const options = parseOptions(process.argv.slice(2))
  try {
    await promote(options)
  } catch (error) {
    reporter(options.json)('promotion', 'failed', error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
