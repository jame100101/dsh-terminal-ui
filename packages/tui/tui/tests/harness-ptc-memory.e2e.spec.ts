/** Real official Node PTC workers; no model transport or synthetic runtime. */
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { boot, createRuntimeResolution, PluginPackages, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { provideCmdline } from '@deepseek-ai/dsh-cmdline'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

describe('official PTC retained worker state', () => {
  let ctx: Context
  let home: string
  let workspace: string
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-tui-ptc-'))
    workspace = join(home, 'workspace')
    await mkdir(workspace)
    vi.stubEnv('DSH_HOME', home)
    const config = join(home, 'cordis.yml')
    await writeFile(config, '[]\n')
    const require = createRequire(import.meta.url)
    const installAnchor = require.resolve('@deepseek-ai/dsh/package.json')
    const resolution = await createRuntimeResolution({ installAnchor, home })
    ctx = await boot('tui-inbox-roundtrip', config, [
      ...loadOverlayPatches('tui-inbox-roundtrip', require.resolve('@deepseek-ai/dsh-base/cordis.patch.yml')),
      { id: 'session-persistence-jsonl', config: { root: join(home, 'sessions') } },
      { id: 'storage-json', config: { root: join(home, 'storages') } },
      { id: 'session-telemetry-otel', disabled: true },
      { id: 'hmr', disabled: true },
      // Agentless calls must mount the fixture cwd, not the repository; Linux isolates /tmp.
      { id: 'sandbox-policy', config: { mode: 'workspace-write', workspaceRoot: workspace } },
      { id: 'ptc-runtime', config: { executionMode: 'persistent-in-memory', stopGraceMs: 200 } },
      { id: 'session-title-llm', disabled: true },
    ], async root => {
      await root.plugin(PluginPackages, { resolution })
      provideCmdline(root, { args: [], exit: () => {} })
    }, pathToFileURL(installAnchor).href)
  }, 120_000)
  afterAll(async () => {
    await ctx?.fiber.dispose(); vi.unstubAllEnvs()
    if (home !== undefined) await rm(home, { recursive: true, force: true })
  })
  it('reuses only the exact owner and loses memory after releasing its process', async () => {
    const runtime = ctx.ptcRuntime
    expect(runtime.programFormat).toBe('scoped-repl')
    expect(ctx.sandboxPolicy.resolve()).toMatchObject({ workspaceRoot: workspace, mode: 'workspace-write' })
    const owner = {}; const other = {}
    const run = (program: string, stateOwner: object) => runtime.run(runtime.resolve({ program, stateOwner, cwd: workspace, bindings: [] }))
    try {
      expect(await run('var parityMemory = 41; parityMemory', owner)).toMatchObject({ value: 41 })
      expect(await run('parityMemory += 1; parityMemory', owner)).toMatchObject({ value: 42 })
      expect(await run('typeof parityMemory', other)).toMatchObject({ value: 'undefined' })
      await runtime.release(owner)
      expect(await run('typeof parityMemory', owner)).toMatchObject({ value: 'undefined' })
    } finally { await runtime.release(owner); await runtime.release(other) }
  }, 30_000)
  it('reports an active async exception and reuses the owner’s worker on the next evaluation', async () => {
    const runtime = ctx.ptcRuntime
    const stateOwner = {}
    const run = (program: string) => runtime.run(runtime.resolve({ program, stateOwner, cwd: workspace, bindings: [] }))
    try {
      expect(await run('var kept = 41; kept')).toMatchObject({ value: 41 })
      const failed = await run('Promise.reject(new Error("async fixture")); await new Promise(() => {})')
      expect(failed.error?.message).toContain('async fixture')
      expect(await run('kept + 1')).toMatchObject({ value: 42 })
    } finally {
      await runtime.release(stateOwner)
    }
  }, 30_000)
  it('replaces an unresponsive worker with an empty worker for the same owner', async () => {
    const runtime = ctx.ptcRuntime
    const owner = {}
    const controller = new AbortController()
    const run = (program: string, signal?: AbortSignal) => runtime.run(runtime.resolve({
      program, stateOwner: owner, cwd: workspace, signal, bindings: [],
    }))
    try {
      expect(await run('var abandoned = 73; abandoned')).toMatchObject({ value: 73 })
      const pending = run(`
        var fs = await import('node:fs')
        fs.writeFileSync('entered-loop', 'ready')
        var until = Date.now() + 15000
        while (Date.now() < until) {}
      `, controller.signal)
      try {
        await expect.poll(() => readFile(join(workspace, 'entered-loop'), 'utf8')).toBe('ready')
        controller.abort()
        const result = await pending
        expect(result.error?.kind).toBe('abort')
        expect(result.error?.message).toContain('retained variables were cleared')
      } finally {
        controller.abort()
        await pending
      }
      expect(await run('typeof abandoned')).toMatchObject({ value: 'undefined' })
    } finally { await runtime.release(owner) }
  }, 30_000)
  it('cooperatively cancels a binding wait and retains variables only for that owner', async () => {
    const runtime = ctx.ptcRuntime
    const owner = {}; const other = {}; const controller = new AbortController()
    const reached = Promise.withResolvers<void>(); const release = Promise.withResolvers<null>()
    const running = runtime.run(runtime.resolve({
      program: 'var retainedMemory = 73; await fixture.hold(null); retainedMemory', stateOwner: owner,
      cwd: workspace, signal: controller.signal,
      bindings: [{ global: 'fixture', functions: { hold: async () => { reached.resolve(); return release.promise } } }],
    }))
    try {
      await Promise.race([reached.promise, running.then(result => { throw new Error(`Worker ended before gate: ${JSON.stringify(result)}`) })])
      controller.abort()
      const result = await running
      expect(result.error?.kind).toBe('abort')
      expect(result.error?.message).toContain('retained variables were preserved')
      release.resolve(null)
      const read = (program: string, stateOwner: object) => runtime.run(runtime.resolve({ program, stateOwner, cwd: workspace, bindings: [] }))
      expect(await read('retainedMemory', owner)).toMatchObject({ value: 73 })
      expect(await read('typeof retainedMemory', other)).toMatchObject({ value: 'undefined' })
    } finally { controller.abort(); release.resolve(null); await runtime.release(owner); await runtime.release(other) }
  }, 30_000)
})
