import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

/** Same resolution the Codex CLI uses: explicit CODEX_HOME, otherwise ~/.codex. */
export function resolveCodexHome(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  const configured = env.CODEX_HOME?.trim()
  return configured !== undefined && configured.length > 0 ? resolve(configured) : join(home, '.codex')
}

/**
 * `model_catalog_json` drives what `model/list` returns to Remote clients.
 * It may be relative to CODEX_HOME, so the signature has to resolve it there.
 */
export function codexModelCatalogPath(configText: string, home: string): string | undefined {
  const match = /^\s*model_catalog_json\s*=\s*(?:"([^"]+)"|'([^']+)')/m.exec(configText)
  const value = match?.[1] ?? match?.[2]
  if (value === undefined || value.length === 0) return undefined
  return isAbsolute(value) ? value : resolve(home, value)
}

export interface CodexConfigSignature {
  /** Hash of config.toml contents: catches same-size model switches. */
  config: string
  /** Catalog path plus mtime/size, so large catalogues are not hashed every poll. */
  catalog: string
}

export function readCodexConfigSignature(home: string): CodexConfigSignature {
  const configPath = join(home, 'config.toml')
  let text = ''
  try {
    text = readFileSync(configPath, 'utf8')
  } catch {
    text = ''
  }
  const config = createHash('sha256').update(text).digest('hex')
  const catalogPath = codexModelCatalogPath(text, home)
  let catalog = 'absent'
  if (catalogPath !== undefined) {
    try {
      const info = statSync(catalogPath)
      catalog = `${catalogPath}:${info.mtimeMs}:${info.size}`
    } catch {
      catalog = `${catalogPath}:missing`
    }
  }
  return { config, catalog }
}

const SIGNATURES_EQUAL = (left: CodexConfigSignature, right: CodexConfigSignature): boolean =>
  left.config === right.config && left.catalog === right.catalog

export interface CodexConfigWatcherOptions {
  home?: string
  pollIntervalMs?: number
  debounceMs?: number
  read?: (home: string) => CodexConfigSignature
}

/**
 * Polls Codex configuration instead of relying on fs.watch: editors and
 * cc-switch rewrite config.toml atomically (rename), which silently breaks
 * path-based watchers. Polling also debounces multiple files written for one
 * switch into a single restart.
 */
export class CodexConfigWatcher {
  private readonly home: string
  private readonly pollIntervalMs: number
  private readonly debounceMs: number
  private readonly read: (home: string) => CodexConfigSignature
  private signature?: CodexConfigSignature
  private pollTimer?: ReturnType<typeof setInterval>
  private notifyTimer?: ReturnType<typeof setTimeout>
  private disposed = false

  constructor(
    private readonly onChange: () => void,
    options: CodexConfigWatcherOptions = {},
  ) {
    this.home = options.home ?? resolveCodexHome()
    this.pollIntervalMs = options.pollIntervalMs ?? 3_000
    this.debounceMs = options.debounceMs ?? 1_500
    this.read = options.read ?? readCodexConfigSignature
  }

  start(): void {
    if (this.disposed || this.pollTimer !== undefined) return
    this.signature = this.safeRead()
    this.pollTimer = setInterval(() => this.check(), this.pollIntervalMs)
    this.pollTimer.unref?.()
  }

  stop(): void {
    this.disposed = true
    if (this.pollTimer !== undefined) clearInterval(this.pollTimer)
    this.pollTimer = undefined
    if (this.notifyTimer !== undefined) clearTimeout(this.notifyTimer)
    this.notifyTimer = undefined
  }

  /** Compare once; exposed so tests and maintenance commands do not wait for the interval. */
  check(): void {
    if (this.disposed) return
    const next = this.safeRead()
    if (this.signature !== undefined && SIGNATURES_EQUAL(this.signature, next)) return
    this.signature = next
    if (this.notifyTimer !== undefined) clearTimeout(this.notifyTimer)
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = undefined
      if (!this.disposed) this.onChange()
    }, this.debounceMs)
    this.notifyTimer.unref?.()
  }

  private safeRead(): CodexConfigSignature {
    try {
      return this.read(this.home)
    } catch {
      return { config: 'unreadable', catalog: 'unreadable' }
    }
  }
}
