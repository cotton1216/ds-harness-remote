import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CodexConfigWatcher,
  codexModelCatalogPath,
  resolveCodexHome,
} from '../src/codex/config-watcher.js'

const homes: string[] = []

async function home(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'codex-config-watch-'))
  homes.push(directory)
  return directory
}

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(homes.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('codex config watcher', () => {
  it('resolves CODEX_HOME and relative model catalogues like the Codex CLI', () => {
    expect(resolveCodexHome({ CODEX_HOME: '/tmp/codex-home' }, '/home/user')).toBe('/tmp/codex-home')
    expect(resolveCodexHome({}, '/home/user')).toBe('/home/user/.codex')
    expect(codexModelCatalogPath('model_catalog_json = "catalog.json"\n', '/home/user/.codex'))
      .toBe('/home/user/.codex/catalog.json')
    expect(codexModelCatalogPath('model = "gpt-6.2-astra"\n', '/home/user/.codex')).toBeUndefined()
  })

  it('notifies once after a model switch, even when several checks land in the debounce window', async () => {
    const directory = await home()
    writeFileSync(join(directory, 'config.toml'), 'model = "10/gpt-6-sol"\n', 'utf8')
    vi.useFakeTimers()
    const changes: number[] = []
    const watcher = new CodexConfigWatcher(() => changes.push(Date.now()), { home: directory, debounceMs: 1_500 })
    watcher.start()

    watcher.check()
    expect(changes).toHaveLength(0)

    writeFileSync(join(directory, 'config.toml'), 'model = "gpt-6.2-astra"\n', 'utf8')
    watcher.check()
    writeFileSync(join(directory, 'config.toml'), 'model = "gpt-6.2-astra"\nmodel_reasoning_effort = "high"\n', 'utf8')
    watcher.check()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(changes).toHaveLength(1)
    watcher.stop()
  })

  it('watches the catalogue referenced by model_catalog_json', async () => {
    const directory = await home()
    writeFileSync(join(directory, 'config.toml'), 'model = "gpt-6.2-astra"\nmodel_catalog_json = "catalog.json"\n', 'utf8')
    writeFileSync(join(directory, 'catalog.json'), '{"models":[]}\n', 'utf8')
    vi.useFakeTimers()
    const changes: number[] = []
    const watcher = new CodexConfigWatcher(() => changes.push(1), { home: directory })
    watcher.start()

    writeFileSync(join(directory, 'catalog.json'), '{"models":[{"model":"gpt-6.2-astra"}]}\n', 'utf8')
    utimesSync(join(directory, 'catalog.json'), new Date(), new Date(Date.now() + 5_000))
    watcher.check()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(changes).toHaveLength(1)
    watcher.stop()
  })

  it('stays quiet without configuration and after disposal', async () => {
    const directory = await home()
    const changes: number[] = []
    const watcher = new CodexConfigWatcher(() => changes.push(1), { home: directory, debounceMs: 1_500 })
    vi.useFakeTimers()
    watcher.start()
    watcher.check()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(changes).toHaveLength(0)

    watcher.stop()
    writeFileSync(join(directory, 'config.toml'), 'model = "gpt-6.2-astra"\n', 'utf8')
    watcher.check()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(changes).toHaveLength(0)
  })
})
