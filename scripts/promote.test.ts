import { expect, test } from 'bun:test'
import {
  cleanEnv,
  connectionsCommand,
  failureCaptureDir,
  parseOptions,
  promotionChecks,
  parseVersion,
  releaseDirectoryName,
  releasesToPrune,
  screenshotCommand,
  selectRollbackRelease,
  terminateProcessGroup,
} from './promote'

test('retire toutes les variables Pupitre avant de lancer la stable', () => {
  expect(cleanEnv({ PATH: '/bin', PUPITRE_INSTANCE: 'dev', PUPITRE_PORT: '4821' }))
    .toEqual({ PATH: '/bin' })
})

test('nomme une release avec le SHA et un horodatage triable', () => {
  expect(releaseDirectoryName('abc1234', new Date('2026-09-01T12:34:56Z')))
    .toBe('abc1234-20260901-123456')
})

test('parse un VERSION.json valide et refuse un contrat incomplet', () => {
  expect(parseVersion('{"sha":"abc","dirty":false,"builtAt":"2026-09-01T12:00:00Z"}'))
    .toEqual({ sha: 'abc', dirty: false, builtAt: '2026-09-01T12:00:00Z' })
  expect(() => parseVersion('{"sha":3}')).toThrow(/VERSION/)
})

test('sélectionne la release immédiatement antérieure pour le rollback', () => {
  const releases = ['fff-20260901-100000', '111-20260901-110000', 'aaa-20260901-120000']
  expect(selectRollbackRelease(releases, releases[2])).toBe(releases[1])
  expect(selectRollbackRelease(releases, releases[1])).toBe(releases[0])
  expect(() => selectRollbackRelease(releases, releases[0])).toThrow(/précédente/)
})

test('purge les anciennes releases sans supprimer la courante', () => {
  const releases = [
    'fff-20260901-100000',
    '111-20260901-110000',
    'eee-20260901-120000',
    '222-20260901-130000',
    'ddd-20260901-140000',
  ]
  expect(releasesToPrune(releases, releases[1], 3)).toEqual([releases[0]])
})

test('arrête aussi les processus WebKit descendants avant une relance', async () => {
  const processGroup = Bun.spawn(['bash', '-c', 'sleep 60 >/dev/null & echo $!; exec 1>&-; wait'], {
    detached: true,
    stdout: 'pipe',
  })
  const childPid = Number((await new Response(processGroup.stdout).text()).trim())

  await terminateProcessGroup(processGroup.pid, { timeoutMs: 2_000 })

  expect(() => process.kill(processGroup.pid, 0)).toThrow()
  expect(() => process.kill(childPid, 0)).toThrow()
})

test('attend la fermeture même quand le processus ne dirige pas un groupe', async () => {
  const child = Bun.spawn(['sleep', '60'])
  await terminateProcessGroup(child.pid, { timeoutMs: 2_000 })
  expect(() => process.kill(child.pid, 0)).toThrow()
})

test('attend 120 s par défaut que la stable redémarre, réglable avec --verify-timeout', () => {
  expect(parseOptions([]).verifyTimeoutSeconds).toBe(120)
  expect(parseOptions(['--verify-timeout', '300']).verifyTimeoutSeconds).toBe(300)
  expect(parseOptions(['--timeout', '60']).verifyTimeoutSeconds).toBe(120)
  expect(() => parseOptions(['--verify-timeout', '0'])).toThrow('--verify-timeout')
})

test('un arbre propre fait passer les deux suites de tests avant le build', () => {
  expect(promotionChecks(false).map((check) => [check.label, check.directory, check.onHead])).toEqual([
    ['tests du sidecar', 'sidecar', false],
    ['tests de l’interface', 'ui', false],
  ])
})

test('un arbre modifié vérifie aussi les types de HEAD, qui n’est pas ce qui sera construit', () => {
  const onHead = promotionChecks(true).filter((check) => check.onHead)
  expect(onHead.map((check) => [check.directory, check.command.join(' ')])).toEqual([
    ['sidecar', 'bunx tsc --noEmit -p .'],
    ['ui', 'bunx tsc -b'],
  ])
})

test('--skip-checks est explicite', () => {
  expect(parseOptions([]).skipChecks).toBe(false)
  expect(parseOptions(['--skip-checks']).skipChecks).toBe(true)
})

test('une promotion refusée range sa capture sous le SHA et l’heure', () => {
  const directory = failureCaptureDir('cb1cc11a', new Date('2026-12-08T17:25:19.041Z'))
  expect(directory.endsWith('/.local/opt/pupitre/promote-failures/cb1cc11a-20261208-172519')).toBe(true)
})

test('la capture d’écran passe par spectacle sous Linux et screencapture sous macOS, sans fenêtre ni bruit', () => {
  expect(screenshotCommand('linux', '/x/ecran.png')).toEqual(['spectacle', '--background', '--nonotify', '--fullscreen', '--output', '/x/ecran.png'])
  expect(screenshotCommand('darwin', '/x/ecran.png')).toEqual(['screencapture', '-x', '/x/ecran.png'])
  expect(screenshotCommand('win32', '/x/ecran.png')).toBeNull()
})

test('le diagnostic liste les connexions du port de la stable', () => {
  expect(connectionsCommand('linux', '4820')).toEqual(['ss', '-tanp', '( sport = :4820 or dport = :4820 )'])
  expect(connectionsCommand('darwin', '4820')).toEqual(['lsof', '-nP', '-iTCP:4820'])
})
