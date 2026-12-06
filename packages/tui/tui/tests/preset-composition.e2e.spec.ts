import { terminalPresetSource } from '../../../../apps/tui-cli/scripts/preset-assets.mjs'
import { readFileSync } from 'node:fs'
import { readTuiSession } from '../src/session-read'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { boot, createRuntimeResolution, PluginPackages, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { provideCmdline } from '@deepseek-ai/dsh-cmdline'
import type { JobOutcome, JobSpec } from '@deepseek-ai/dsh-jobs'
import { ToolCallId, createUserMessage, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import { WorkflowRunId } from '@deepseek-ai/dsh-workflow'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { MockAdapter, textResponse } from './mock-adapter.ts'
import { createForkAgent, createForkArtifact } from '../src/fork-lifecycle'
import { projectJobsRows, subscribeVisibleJobs } from '../src/jobs-projection'
import { pluginInventoryEntries, profilePatchEntry } from '../src/patch-toggle'
import { applyTuiPreset, createTuiAgent, recordedPreset, resolveTuiPreset, SessionPresetQueue } from '../src/preset-lifecycle'
import { prepareTuiResume, replayTuiResumeOrDispose, resolveTuiReasoning } from '../src/resume-lifecycle'
import {
  createWorkflowProjection, foldWorkflowSessionEvents, projectWorkflowSessionDelivery,
} from '../src/workflow-projection'

/* oxlint-disable typescript/no-unsafe-argument -- Oxlint resolves this cross-package boot fixture outside a test compiler face. */
/* oxlint-disable typescript/no-unsafe-assignment -- Oxlint resolves this cross-package boot fixture outside a test compiler face. */
/* oxlint-disable typescript/no-unsafe-call -- Oxlint resolves this cross-package boot fixture outside a test compiler face. */
/* oxlint-disable typescript/no-unsafe-member-access -- Oxlint resolves this cross-package boot fixture outside a test compiler face. */
/* oxlint-disable typescript/no-unsafe-return -- Oxlint resolves this cross-package boot fixture outside a test compiler face. */

const root = fileURLToPath(new URL('../../../..', import.meta.url))
const installAnchor = createRequire(import.meta.url).resolve('@deepseek-ai/dsh/package.json')
const basePatch = createRequire(import.meta.url).resolve('@deepseek-ai/dsh-base/cordis.patch.yml')
const tuiPatch = join(root, 'apps', 'tui-cli', 'plugin', 'cordis.patch.yml')
const localSkill = 'tui-preset-local-proof'

function commandNames(ctx: Context, agent: Agent): string[] {
  return (ctx.get('commands')?.list(agent) ?? []).map(command => command.name).sort()
}

function toolNames(ctx: Context, agent: Agent): string[] {
  return ctx.tools.getAll(agent).map(tool => tool.name).sort()
}

function appendCompletedTurn(agent: Agent, turn = 1): void {
  agent.session.append('turn/start', { turn })
  agent.session.append('turn/end', { turn, reason: { kind: 'completed' } })
}

function pendingJob(label: string, owner?: Agent): JobSpec {
  let settle!: (outcome: JobOutcome) => void
  const done = new Promise<JobOutcome>((resolve) => { settle = resolve })
  return {
    kind: 'bash',
    label,
    ...(owner === undefined ? {} : { owner: owner.id }),
    run: () => ({
      done,
      cancel: () => { settle({ status: 'killed' }) },
    }),
  }
}

async function skillNames(ctx: Context, agent: Agent, cwd: string): Promise<string[]> {
  return (await ctx.skills.list({ scope: agent, cwd })).map(skill => skill.name).sort()
}

async function bootTuiComposition(home: string): Promise<Context> {
  const profileDir = join(home, 'profiles', 'spec')
  const settingsFile = join(home, 'settings.yaml')
  await mkdir(profileDir, { recursive: true })
  await writeFile(settingsFile, '{}\n')
  await writeFile(join(profileDir, 'cordis.yml'), '[]\n')
  const presetFiles = await Promise.all(['standard', 'ptc', 'minimal', 'cordis'].map(async id => {
    const filename = join(profileDir, `${id}.patch.yml`)
    await writeFile(filename, terminalPresetSource(readFileSync(createRequire(import.meta.url).resolve(`@deepseek-ai/dsh-web-app/presets/${id}.patch.yml`), 'utf8')))
    return filename
  }))
  const resolution = await createRuntimeResolution({ installAnchor, home })
  return await boot('dsh-tui-preset-test', join(profileDir, 'cordis.yml'), [
    ...loadOverlayPatches('dsh-tui-preset-test', basePatch),
    ...loadOverlayPatches('dsh-tui-preset-test', tuiPatch),
    ...presetFiles.flatMap(filename => loadOverlayPatches('dsh-tui-preset-test', filename)),
    { id: 'tui', disabled: true },
    { id: 'mcp-manager', config: { servers: {
      handbook: { enabled: false, transport: 'stdio', command: 'node', toolLoading: 'on-demand' },
    } } },
    { id: 'settings', config: { path: settingsFile, watch: false } },
    { id: 'session-persistence-jsonl', config: { root: join(home, 'sessions') } },
    { id: 'storage-json', config: { root: join(home, 'storages') } },
    { id: 'session-telemetry-otel', disabled: true },

  ], async (bootCtx) => { await bootCtx.plugin(PluginPackages, { resolution }); provideCmdline(bootCtx, { args: [], exit: () => {} }) }, pathToFileURL(installAnchor).href)
}

async function resumeColdTuiSession(ctx: Context, sessionId: SessionId) {
  const snapshot = await readTuiSession(ctx.sessionQuery, sessionId)
  return prepareTuiResume(
    ctx,
    sessionId,
    { header: snapshot.session, events: snapshot.events },
    ctx.agentDefaultModel.currentSelection(),
  )
}

async function persistAndDisposeTuiAgent(
  ctx: Context,
  created: Awaited<ReturnType<typeof createTuiAgent>>,
): Promise<void> {
  if (created.agent.session.snapshotEvents().length === 0) appendCompletedTurn(created.agent)
  expect(await ctx.sessions.flush(created.agent.session)).toBe(true)
  await created.handle.dispose()
}

describe('shipped TUI preset composition', () => {
  let ctx: Context
  let home: string
  let workspace: string

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-tui-preset-'))
    workspace = join(home, 'workspace')
    const skillDir = join(workspace, '.agents', 'skills', localSkill)
    await mkdir(skillDir, { recursive: true })
    await writeFile(join(skillDir, 'SKILL.md'), [
      '---',
      `name: ${localSkill}`,
      'description: Proves that local skill discovery belongs to the active preset.',
      '---',
      '',
      'Body.',
      '',
    ].join('\n'))
    ctx = await bootTuiComposition(home)
  }, 120_000)

  afterAll(async () => {
    await ctx?.fiber.dispose()
    if (home !== undefined) await rm(home, { recursive: true, force: true })
  })

  it('reads the official keyed MCP server configuration without starting a disabled server', () => {
    expect(ctx.mcpManager.list()).toEqual([{ name: 'handbook', configured: true, status: { state: 'disabled' } }])
    expect(ctx.tools.getAll().filter(tool => tool.name.startsWith('mcp__handbook__'))).toEqual([])
  })

  it('resolves the configured default before creation and records the mounted id in the header', async () => {
    const selection = { ...ctx.agentDefaultModel.currentSelection(), reasoningEffort: ReasoningEffortId('high') }
    const readDefault = vi.spyOn(ctx.agentDefaultModel, 'currentSelection').mockReturnValueOnce(selection)
    const created = await createTuiAgent(ctx, workspace).finally(() => readDefault.mockRestore())
    try {
      expect(created.agent.model.current()).toEqual(selection)
      const expected = (await ctx.agentPresets.resolve(undefined)).id
      expect(created.presetId).toBe(expected)
      expect(created.agent.session.header.agentPreset).toBe(expected)
      expect(ctx.agentPresets.composedPreset(created.agent.ctx)).toBe(expected)
      expect(commandNames(ctx, created.agent)).toEqual(expect.arrayContaining(['compact', 'plan']))
      expect(toolNames(ctx, created.agent)).not.toContain('schedule_create')
      expect(await skillNames(ctx, created.agent, workspace)).toContain(localSkill)
    } finally {
      await created.handle.dispose()
    }
  })

  it.each([
    { provider: 'deepseek-account', defaultEffort: 'high', levels: ['low', 'high', 'max'] },
    { provider: 'deepseek-official', defaultEffort: 'high', levels: ['low', 'high', 'max'] },
    { provider: 'deepseek-official', defaultEffort: 'off', levels: ['off', 'low', 'high', 'max'] },
    { provider: 'gateway', defaultEffort: 'high', levels: ['off', 'low', 'high', 'xhigh'] },
  ])('offers the picker levels for $provider with default $defaultEffort and retains a saved Off', async ({ provider, defaultEffort, levels }) => {
    const model = 'fixture'
    const efforts = ['off', 'low', 'high', provider === 'gateway' ? 'xhigh' : 'max']
    const readInfo = vi.spyOn(ctx.llm, 'resolveModelInfo').mockResolvedValueOnce({
      provider, id: model, name: model,
      reasoning: {
        defaultEffort: ReasoningEffortId(defaultEffort),
        efforts: efforts.map(name => ({ id: ReasoningEffortId(name), name })),
      },
    })
    try {
      expect(await resolveTuiReasoning(ctx, { provider, model, reasoningEffort: ReasoningEffortId('off') }))
        .toEqual({ effort: 'off', levels })
    } finally {
      readInfo.mockRestore()
    }
  })

  it('uses official select once and saves a started-session default without recomposition', async () => {
    const created = await createTuiAgent(ctx, workspace, 'standard')
    let saved = ''
    const options = { registry: ctx.agentPresets, agent: created.agent, id: 'minimal',
      isCurrent: () => true, isBusy: () => false, isLocked: () => false,
      saveDefault: async (id: string) => { saved = id },
    }
    try {
      const count = () => created.agent.session.snapshotEvents().filter(e => e.type === 'agent-preset/selected').length
      const before = count()
      expect(await applyTuiPreset(options)).toBe('switched')
      expect(count()).toBe(before + 1)
      expect(ctx.agentPresets.composedPreset(created.agent.ctx)).toBe('minimal')
      expect(recordedPreset(created.agent.session.header, created.agent.session.snapshotEvents())).toBe('minimal')
      expect(commandNames(ctx, created.agent)).not.toContain('plan')
      appendCompletedTurn(created.agent)
      expect(await applyTuiPreset({ ...options, id: 'standard', isLocked: () => true })).toBe('saved-default')
      expect(saved).toBe('standard')
      expect(count()).toBe(before + 1)
      expect(ctx.agentPresets.composedPreset(created.agent.ctx)).toBe('minimal')
      const next = await createTuiAgent(ctx, workspace, saved)
      try { expect(ctx.agentPresets.composedPreset(next.agent.ctx)).toBe('standard') }
      finally { await next.handle.dispose() }
    } finally { await created.handle.dispose() }
  })

  it('separates root profile rows from preset-only plugin rows', async () => {
    const created = await createTuiAgent(ctx, workspace, 'standard')
    try {
      const entries = [...ctx.loader.entries()]
      const inventory = pluginInventoryEntries(entries)
      expect(inventory.filter(entry => entry.options.id === 'tool-fs')).toHaveLength(1)
      expect(profilePatchEntry(entries, 'agent-default-model')?.id).toBe('include:agent-default-model')
      expect(profilePatchEntry(entries, 'tool-fs')?.id).toBe('include:tool-fs')
      expect(profilePatchEntry(entries, 'persona')).toBeUndefined()
    } finally {
      await created.handle.dispose()
    }
  })

  it('switches standard to minimal and back with commands, skills, tools, prompt, marker event, and composition aligned', async () => {
    const created = await createTuiAgent(ctx, workspace, 'standard')
    try {
      const minimal = await ctx.agentPresets.recompose(created.agent.ctx, 'minimal')
      created.agent.session.append('agent-preset/selected', { agentPreset: minimal.id })

      expect(commandNames(ctx, created.agent)).toContain('compact')
      expect(commandNames(ctx, created.agent)).not.toContain('plan')
      expect(await skillNames(ctx, created.agent, workspace)).not.toContain(localSkill)
      expect(ctx.agentPresets.composedPreset(created.agent.ctx)).toBe('minimal')
      expect(recordedPreset(created.agent.session.header, created.agent.session.snapshotEvents())).toBe('minimal')
      const minimalAssembly = await ctx.systemPrompt.assemble({ scope: created.agent })
      expect(minimalAssembly.sections).toEqual([
        { name: 'deployment:persona-prefix', text: 'You are a helpful software engineer assistant.', complete: true, order: 0 },
      ])
      expect(minimalAssembly.tools.map(tool => tool.name)).toEqual([process.platform === 'win32' ? 'pwsh' : 'bash', 'read_image'])

      const standard = await ctx.agentPresets.recompose(created.agent.ctx, 'standard')
      created.agent.session.append('agent-preset/selected', { agentPreset: standard.id })

      expect(commandNames(ctx, created.agent)).toEqual(expect.arrayContaining(['compact', 'plan']))
      expect(toolNames(ctx, created.agent)).not.toContain('schedule_create')
      expect(await skillNames(ctx, created.agent, workspace)).toContain(localSkill)
      expect(ctx.agentPresets.composedPreset(created.agent.ctx)).toBe('standard')
      expect(recordedPreset(created.agent.session.header, created.agent.session.snapshotEvents())).toBe('standard')
      expect(toolNames(ctx, created.agent)).toEqual(expect.arrayContaining([process.platform === 'win32' ? 'pwsh' : 'bash', 'read', 'skill', 'write', 'apply_patch']))
    } finally {
      await created.handle.dispose()
    }
  })

  it('activates code and cordis capabilities rather than changing only metadata', async () => {
    const created = await createTuiAgent(ctx, workspace)
    try {
      await ctx.agentPresets.recompose(created.agent.ctx, 'ptc')
      const codeAssembly = await ctx.systemPrompt.assemble({ scope: created.agent })
      expect(codeAssembly.tools.map(tool => tool.name)).toEqual(['run_code'])

      await ctx.agentPresets.recompose(created.agent.ctx, 'cordis')
      expect(toolNames(ctx, created.agent).filter(name => name.startsWith('cordis_'))).toEqual([
        'cordis_inspect',
      ])
      expect(await skillNames(ctx, created.agent, workspace)).toContain('dsh-doc')
    } finally {
      await created.handle.dispose()
    }
  })

  it('carries the actual selected preset into a new session header and mount', async () => {
    const current = await createTuiAgent(ctx, workspace)
    const selected = await ctx.agentPresets.recompose(current.agent.ctx, 'minimal')
    current.agent.session.append('agent-preset/selected', { agentPreset: selected.id })

    const next = await createTuiAgent(ctx, workspace, recordedPreset(current.agent.session.header, current.agent.session.snapshotEvents()))
    try {
      expect(next.agent.session.header.agentPreset).toBe('minimal')
      expect(ctx.agentPresets.composedPreset(next.agent.ctx)).toBe('minimal')
      expect(commandNames(ctx, next.agent)).not.toEqual(expect.arrayContaining(['compact', 'plan']))
    } finally {
      await next.handle.dispose()
      await current.handle.dispose()
    }
  })

  it('persists and resumes a default-preset fork with matching durable metadata and composition', async () => {
    const parent = await createTuiAgent(ctx, workspace, 'standard')
    let child: Awaited<ReturnType<typeof prepareTuiResume>> | undefined
    try {
      appendCompletedTurn(parent.agent)
      const childId = await createForkArtifact(ctx, { source: parent.agent, cwd: workspace })
      expect(childId).not.toBeNull()
      if (childId === null) throw new Error('expected completed parent turn to produce a fork')
      expect(ctx.agents.get(childId)).toBeUndefined()
      const cold = await readTuiSession(ctx.sessionQuery, childId)
      expect(cold.session).toMatchObject({
        agentPreset: parent.presetId,
        parentSession: parent.agent.id,
        isSeeded: true,
      })
      expect(Number(cold.inheritedEventCount)).toBe(parent.agent.session.snapshotEvents().length)
      child = await resumeColdTuiSession(ctx, childId)
      expect(child.handle.agent.session.header.agentPreset).toBe(parent.presetId)
      expect(ctx.agentPresets.composedPreset(child.handle.agent.ctx)).toBe(parent.presetId)
      expect(commandNames(ctx, child.handle.agent)).toEqual(expect.arrayContaining(['compact', 'plan']))
    } finally {
      await child?.handle.dispose()
      await parent.handle.dispose()
    }
  })

  it('persists and resumes a switched-preset fork under the seed effective preset', async () => {
    const parent = await createTuiAgent(ctx, workspace, 'standard')
    let child: Awaited<ReturnType<typeof prepareTuiResume>> | undefined
    try {
      const minimal = await ctx.agentPresets.recompose(parent.agent.ctx, 'minimal')
      parent.agent.session.append('agent-preset/selected', { agentPreset: minimal.id })
      appendCompletedTurn(parent.agent)
      const childId = await createForkArtifact(ctx, { source: parent.agent, cwd: workspace })
      expect(childId).not.toBeNull()
      if (childId === null) throw new Error('expected completed parent turn to produce a fork')
      const cold = await readTuiSession(ctx.sessionQuery, childId)
      expect(cold.session.agentPreset).toBe('minimal')
      child = await resumeColdTuiSession(ctx, childId)
      expect(ctx.agentPresets.composedPreset(child.handle.agent.ctx)).toBe('minimal')
      expect(commandNames(ctx, child.handle.agent)).not.toEqual(expect.arrayContaining(['compact', 'plan']))
      expect(toolNames(ctx, child.handle.agent)).not.toEqual(expect.arrayContaining(['skill']))
    } finally {
      await child?.handle.dispose()
      await parent.handle.dispose()
    }
  })

  it('does not publish a fork when its recorded preset cannot resolve', async () => {
    const parent = await createTuiAgent(ctx, workspace, 'standard')
    try {
      appendCompletedTurn(parent.agent)
      const before = ctx.agents.list().length
      await expect(createForkAgent(ctx, {
        seed: parent.agent.session.snapshotEvents(),
        cwd: workspace,
        parentSession: parent.agent.id,
        presetId: 'missing-preset',
        selection: parent.selection,
      })).rejects.toThrow(/missing-preset/u)
      expect(ctx.agents.list()).toHaveLength(before)
    } finally {
      await parent.handle.dispose()
    }
  })

  it('rolls a fork back when preset mounting fails after child preparation starts', async () => {
    const parent = await createTuiAgent(ctx, workspace, 'standard')
    const mount = vi.spyOn(ctx.agentPresets, 'mount').mockRejectedValueOnce(new Error('mount failed for test'))
    try {
      appendCompletedTurn(parent.agent)
      const liveBefore = ctx.agents.list()
      const sessionsBefore = ctx.sessions.list()
      await expect(createForkAgent(ctx, {
        seed: parent.agent.session.snapshotEvents(),
        cwd: workspace,
        parentSession: parent.agent.id,
        presetId: 'standard',
        selection: parent.selection,
      })).rejects.toThrow('mount failed for test')
      expect(ctx.agents.list()).toEqual(liveBefore)
      expect(ctx.sessions.list()).toEqual(sessionsBefore)
    } finally {
      mount.mockRestore()
      await parent.handle.dispose()
    }
  })

  it('rolls a fork back when its durability barrier fails after publication', async () => {
    const parent = await createTuiAgent(ctx, workspace, 'standard')
    const offFlush = ctx.on('session/flush', () => {
      throw new Error('fork flush failed for test')
    })
    try {
      appendCompletedTurn(parent.agent)
      const liveBefore = ctx.agents.list()
      const sessionsBefore = ctx.sessions.list()
      await expect(createForkArtifact(ctx, { source: parent.agent, cwd: workspace }))
        .rejects.toThrow('fork flush failed for test')
      expect(ctx.agents.list()).toEqual(liveBefore)
      expect(ctx.sessions.list()).toEqual(sessionsBefore)
    } finally {
      offFlush()
      await parent.handle.dispose()
    }
  })

  it('resumes a fork on its seed route and keeps that route for the next real request', async () => {
    const reasoning = {
      efforts: [
        { id: ReasoningEffortId('low'), name: 'Low' },
        { id: ReasoningEffortId('high'), name: 'High' },
      ],
      defaultEffort: ReasoningEffortId('low'),
    }
    const adapter = new MockAdapter([textResponse('fork route ok')], reasoning)
    const offAdapter = ctx.llm.registerAdapter(['fork-route-a', 'fork-route-b'], adapter)
    const parent = await createTuiAgent(ctx, workspace, 'standard')
    let child: Awaited<ReturnType<typeof prepareTuiResume>> | undefined
    try {
      parent.agent.session.append('turn/start', { turn: 1 })
      parent.agent.session.append('request/header', {
        header: {
          config: {
            provider: 'fork-route-a',
            model: 'model-a',
            reasoningEffort: ReasoningEffortId('high'),
          },
        },
        reason: 'initial',
      })
      parent.agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      parent.agent.session.append('turn/start', { turn: 2 })
      parent.agent.session.append('request/header', {
        header: {
          config: {
            provider: 'fork-route-b',
            model: 'model-b',
            reasoningEffort: ReasoningEffortId('low'),
          },
        },
        reason: 'change',
      })
      parent.agent.session.append('turn/end', { turn: 2, reason: { kind: 'completed' } })

      const childId = await createForkArtifact(ctx, { source: parent.agent, cwd: workspace, atSeq: 1 })
      expect(childId).not.toBeNull()
      if (childId === null) throw new Error('expected the first completed turn to produce a fork')
      child = await resumeColdTuiSession(ctx, childId)
      expect(child.selection).toEqual({
        provider: 'fork-route-a',
        model: 'model-a',
        reasoningEffort: ReasoningEffortId('high'),
      })
      expect(child.reasoning).toEqual({ effort: 'high', levels: ['low', 'high'] })

      child.handle.agent.followup(createUserMessage({
        content: [{ type: 'text', text: 'continue on the fork route' }],
        source: { kind: 'user' },
      }))
      await child.handle.agent.whenIdle()
      expect(adapter.requests).toHaveLength(1)
      expect(adapter.requests[0]).toMatchObject({
        provider: 'fork-route-a',
        model: 'model-a',
        reasoningEffort: 'high',
      })
      expect(child.handle.agent.session.requestHeader()?.config).toMatchObject({
        provider: 'fork-route-a',
        model: 'model-a',
        reasoningEffort: 'high',
      })
    } finally {
      await child?.handle.dispose()
      await parent.handle.dispose()
      offAdapter()
    }
  })

  it('resumes the target route instead of the current surface route and keeps it for the next request', async () => {
    const reasoning = {
      efforts: [
        { id: ReasoningEffortId('low'), name: 'Low' },
        { id: ReasoningEffortId('high'), name: 'High' },
      ],
      defaultEffort: ReasoningEffortId('low'),
    }
    const adapter = new MockAdapter([textResponse('target first'), textResponse('target resumed')], reasoning)
    const offAdapter = ctx.llm.registerAdapter(['resume-route-a', 'resume-route-b'], adapter)
    const target = await createTuiAgent(ctx, workspace, 'standard')
    let current: Awaited<ReturnType<typeof createTuiAgent>> | undefined
    let resumed: Awaited<ReturnType<typeof prepareTuiResume>> | undefined
    try {
      target.agent.model.select({
        provider: 'resume-route-a',
        model: 'model-a',
        reasoningEffort: ReasoningEffortId('high'),
      })
      target.agent.followup(createUserMessage({
        content: [{ type: 'text', text: 'record target route' }],
        source: { kind: 'user' },
      }))
      await target.agent.whenIdle()
      expect(adapter.requests[0]).toMatchObject({
        provider: 'resume-route-a', model: 'model-a', reasoningEffort: 'high',
      })
      const targetId = target.agent.id
      expect(await ctx.sessions.flush(target.agent.session)).toBe(true)
      await target.handle.dispose()

      current = await createTuiAgent(ctx, workspace, 'minimal')
      current.agent.model.select({
        provider: 'resume-route-b',
        model: 'model-b',
        reasoningEffort: ReasoningEffortId('low'),
      })
      const snapshot = await readTuiSession(ctx.sessionQuery, targetId)
      resumed = await prepareTuiResume(
        ctx,
        targetId,
        { header: snapshot.session, events: snapshot.events },
        ctx.agentDefaultModel.currentSelection(),
      )
      expect(resumed.selection).toEqual({
        provider: 'resume-route-a', model: 'model-a', reasoningEffort: ReasoningEffortId('high'),
      })
      expect(resumed.reasoning).toEqual({ effort: 'high', levels: ['low', 'high'] })
      expect(current.agent.model.current()).toEqual({
        provider: 'resume-route-b', model: 'model-b', reasoningEffort: ReasoningEffortId('low'),
      })

      await current.handle.dispose()
      current = undefined
      resumed.handle.agent.followup(createUserMessage({
        content: [{ type: 'text', text: 'continue target route after resume' }],
        source: { kind: 'user' },
      }))
      await resumed.handle.agent.whenIdle()
      expect(adapter.requests.at(-1)).toMatchObject({
        provider: 'resume-route-a', model: 'model-a', reasoningEffort: 'high',
      })
      expect(resumed.handle.agent.session.requestHeader()?.config).toMatchObject({
        provider: 'resume-route-a', model: 'model-a', reasoningEffort: 'high',
      })
    } finally {
      await resumed?.handle.dispose()
      await current?.handle.dispose()
      if (ctx.agents.get(target.agent.id) === target.agent) await target.handle.dispose()
      offAdapter()
    }
  })

  it('leaves the current Agent and composition intact when resumed preset setup fails', async () => {
    const target = await createTuiAgent(ctx, workspace, 'standard')
    appendCompletedTurn(target.agent)
    const targetId = target.agent.id
    await persistAndDisposeTuiAgent(ctx, target)
    const current = await createTuiAgent(ctx, workspace, 'minimal')
    const mount = vi.spyOn(ctx.agentPresets, 'mount').mockRejectedValueOnce(new Error('resume mount failed for test'))
    try {
      const snapshot = await readTuiSession(ctx.sessionQuery, targetId)
      await expect(prepareTuiResume(
        ctx,
        targetId,
        { header: snapshot.session, events: snapshot.events },
        ctx.agentDefaultModel.currentSelection(),
      )).rejects.toThrow('resume mount failed for test')
      expect(ctx.agents.get(current.agent.id)).toBe(current.agent)
      expect(ctx.agents.get(targetId)).toBeUndefined()
      expect(ctx.agentPresets.composedPreset(current.agent.ctx)).toBe('minimal')
    } finally {
      mount.mockRestore()
      await current.handle.dispose()
    }
  })

  it('rejects a retired recorded route before publishing or changing the current surface Agent', async () => {
    const adapter = new MockAdapter([textResponse('record route before retirement')])
    const offAdapter = ctx.llm.registerAdapter(['resume-retired-route'], adapter)
    const target = await createTuiAgent(ctx, workspace, 'standard')
    target.agent.model.select({
      provider: 'resume-retired-route',
      model: 'retired-model',
    })
    target.agent.followup(createUserMessage({
      content: [{ type: 'text', text: 'record the route that will retire' }],
      source: { kind: 'user' },
    }))
    await target.agent.whenIdle()
    const targetId = target.agent.id
    await persistAndDisposeTuiAgent(ctx, target)
    offAdapter()

    const current = await createTuiAgent(ctx, workspace, 'minimal')
    const currentSelection = { ...current.agent.model.current() }
    try {
      const snapshot = await readTuiSession(ctx.sessionQuery, targetId)
      await expect(prepareTuiResume(
        ctx,
        targetId,
        { header: snapshot.session, events: snapshot.events },
        ctx.agentDefaultModel.currentSelection(),
      )).rejects.toThrow(/resume-retired-route|adapter/ui)
      expect(ctx.agents.get(current.agent.id)).toBe(current.agent)
      expect(ctx.agents.get(targetId)).toBeUndefined()
      expect(current.agent.model.current()).toEqual(currentSelection)
      expect(ctx.agentPresets.composedPreset(current.agent.ctx)).toBe('minimal')
    } finally {
      await current.handle.dispose()
    }
  })

  it('uses the deployment fallback when a resumed legacy Session has no request header', async () => {
    const target = await createTuiAgent(ctx, workspace, 'standard')
    const targetId = target.agent.id
    await persistAndDisposeTuiAgent(ctx, target)
    const snapshot = await readTuiSession(ctx.sessionQuery, targetId)
    const offAdapter = ctx.llm.registerAdapter(['legacy-deployment-provider'], new MockAdapter([], {
      efforts: [{ id: ReasoningEffortId('low'), name: 'Low' }],
      defaultEffort: ReasoningEffortId('low'),
    }))
    const fallback = {
      provider: 'legacy-deployment-provider',
      model: 'legacy-deployment-model',
      reasoningEffort: ReasoningEffortId('low'),
    }
    let resumed: Awaited<ReturnType<typeof prepareTuiResume>> | undefined
    try {
      resumed = await prepareTuiResume(
        ctx,
        targetId,
        { header: snapshot.session, events: snapshot.events },
        fallback,
      )
      expect(resumed.selection).toEqual(fallback)
      expect(resumed.handle.agent.model.current()).toEqual(fallback)
      expect(resumed.handle.agent.options).toMatchObject(fallback)
    } finally {
      await resumed?.handle.dispose()
      offAdapter()
    }
  })

  it('forwards cancellation into a pending resume preparation', async () => {
    const target = await createTuiAgent(ctx, workspace, 'standard')
    const targetId = target.agent.id
    await persistAndDisposeTuiAgent(ctx, target)
    const current = await createTuiAgent(ctx, workspace, 'minimal')
    const entered = Promise.withResolvers<undefined>()
    let observedSignal: AbortSignal | undefined
    const resume = vi.spyOn(ctx.agents, 'resume').mockImplementation(async (options) => {
      observedSignal = options.signal
      entered.resolve(undefined)
      await new Promise<undefined>((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => {
          const reason = options.signal?.reason
          reject(reason instanceof Error ? reason : new Error('resume aborted'))
        }, { once: true })
      })
      throw new Error('unreachable resume completion')
    })
    try {
      const snapshot = await readTuiSession(ctx.sessionQuery, targetId)
      const controller = new AbortController()
      const pending = prepareTuiResume(
        ctx,
        targetId,
        { header: snapshot.session, events: snapshot.events },
        ctx.agentDefaultModel.currentSelection(),
        controller.signal,
      )
      await entered.promise
      controller.abort(new Error('cancel resume test'))
      await expect(pending).rejects.toThrow('cancel resume test')
      expect(observedSignal).toBe(controller.signal)
      expect(ctx.agents.get(current.agent.id)).toBe(current.agent)
    } finally {
      resume.mockRestore()
      await current.handle.dispose()
    }
  })

  it('disposes a published resume target when projection replay fails before the surface swap', async () => {
    const target = await createTuiAgent(ctx, workspace, 'standard')
    const targetId = target.agent.id
    await persistAndDisposeTuiAgent(ctx, target)
    const current = await createTuiAgent(ctx, workspace, 'minimal')
    const prepared = await resumeColdTuiSession(ctx, targetId)
    expect(ctx.agents.get(targetId)).toBe(prepared.handle.agent)
    await expect(replayTuiResumeOrDispose(prepared.handle, async () => {
      throw new Error('projection replay failed for test')
    })).rejects.toThrow('projection replay failed for test')
    try {
      expect(ctx.agents.get(targetId)).toBeUndefined()
      expect(ctx.agents.get(current.agent.id)).toBe(current.agent)
      expect(ctx.agentPresets.composedPreset(current.agent.ctx)).toBe('minimal')
    } finally {
      await current.handle.dispose()
    }
  })

  it('isolates two real Agent workflow streams although the process-global lifecycle observes both', async () => {
    const agentA = await createTuiAgent(ctx, workspace, 'standard')
    const agentB = await createTuiAgent(ctx, workspace, 'standard')
    const globalStarts: string[] = []
    const deliveredSessions = new Set<Session>()
    let currentProjection = createWorkflowProjection()
    const offStarts = ctx.on('workflow/start', (info) => { globalStarts.push(String(info.id)) })
    const offDispatch = ctx.on('session/event', (source, event) => {
      deliveredSessions.add(source)
      const next = projectWorkflowSessionDelivery(
        agentA.agent.session,
        source,
        currentProjection,
        event,
      )
      if (next !== null) currentProjection = next
    }, { global: true })
    try {
      const execute = async (agent: Agent, name: string, callId: string) => {
        const batch = await ctx.tools.execute({
          agent,
          signal: new AbortController().signal,
          calls: [{
            type: 'tool-call', id: ToolCallId(callId), name: 'workflow',
            arguments: JSON.stringify({ script: 'return 1', meta: { name, description: `${name} isolation proof` } }),
          }],
        })
        expect(batch.results).toHaveLength(1)
        return batch.results[0]!.result
      }
      const [resultA, resultB] = await Promise.all([
        execute(agentA.agent, 'current-workflow', 'tui-workflow-current'),
        execute(agentB.agent, 'foreign-workflow', 'tui-workflow-foreign'),
      ])
      expect(resultA.isError).toBe(false)
      expect(resultB.isError).toBe(false)
      expect(globalStarts).toHaveLength(2)
      expect(deliveredSessions.has(agentA.agent.session)).toBe(true)
      expect(deliveredSessions.has(agentB.agent.session)).toBe(true)
      expect([...currentProjection.values()].map(row => row.name)).toEqual(['current-workflow'])
      expect([...foldWorkflowSessionEvents(agentA.agent.session.snapshotEvents()).values()].map(row => row.name))
        .toEqual(['current-workflow'])
      expect([...foldWorkflowSessionEvents(agentB.agent.session.snapshotEvents()).values()].map(row => row.name))
        .toEqual(['foreign-workflow'])
    } finally {
      offDispatch()
      offStarts()
      await agentB.handle.dispose()
      await agentA.handle.dispose()
    }
  })

  it('reconstructs only the resumed Session workflow rows from persisted history', async () => {
    const target = await createTuiAgent(ctx, workspace, 'standard')
    const targetRun = WorkflowRunId('resume-target-workflow')
    target.agent.session.append('tool-workflow/run-start', { runId: targetRun, name: 'target-history' })
    target.agent.session.append('tool-workflow/run-end', { runId: targetRun, stopReason: 'completed' })
    const targetId = target.agent.id
    await persistAndDisposeTuiAgent(ctx, target)

    const current = await createTuiAgent(ctx, workspace, 'standard')
    const currentRun = WorkflowRunId('current-surface-workflow')
    current.agent.session.append('tool-workflow/run-start', { runId: currentRun, name: 'current-history' })
    let resumed: Awaited<ReturnType<typeof prepareTuiResume>> | undefined
    try {
      const snapshot = await readTuiSession(ctx.sessionQuery, targetId)
      resumed = await prepareTuiResume(
        ctx,
        targetId,
        { header: snapshot.session, events: snapshot.events },
        ctx.agentDefaultModel.currentSelection(),
      )
      expect([...foldWorkflowSessionEvents(resumed.events).values()]).toEqual([{
        id: targetRun,
        name: 'target-history',
        status: 'completed',
        agentsStarted: 0,
      }])
      expect([...foldWorkflowSessionEvents(current.agent.session.snapshotEvents()).values()].map(row => row.name))
        .toEqual(['current-history'])
    } finally {
      await resumed?.handle.dispose()
      await current.handle.dispose()
    }
  })

  it('projects real JobRegistry ownership and refreshes only the current Agent plus unowned work', async () => {
    const agentA = await createTuiAgent(ctx, workspace, 'standard')
    const agentB = await createTuiAgent(ctx, workspace, 'standard')
    const offController = ctx.jobs.attachController('tui-jobs-projection-test')
    let current = agentA.agent
    const refreshes: string[][] = []
    const offChanges = subscribeVisibleJobs(ctx.jobs, () => current, () => {
      refreshes.push(projectJobsRows(ctx.jobs, current, Date.now()).map(row => row.label))
    })
    try {
      const jobA = ctx.jobs.start(pendingJob('owned-a', agentA.agent))
      const refreshesAfterA = refreshes.length
      const jobB = ctx.jobs.start(pendingJob('owned-b', agentB.agent))
      expect(refreshes).toHaveLength(refreshesAfterA)
      const unowned = ctx.jobs.start(pendingJob('unowned'))
      expect(projectJobsRows(ctx.jobs, agentA.agent, Date.now()).map(row => row.label))
        .toEqual(['owned-a', 'unowned'])
      expect(projectJobsRows(ctx.jobs, agentB.agent, Date.now()).map(row => row.label))
        .toEqual(['owned-b', 'unowned'])
      expect(refreshes.at(-1)).toEqual(['owned-a', 'unowned'])

      current = agentB.agent
      const jobB2 = ctx.jobs.start(pendingJob('owned-b-2', agentB.agent))
      expect(refreshes.at(-1)).toEqual(['owned-b', 'unowned', 'owned-b-2'])
      expect(() => ctx.jobs.kill(jobB, agentA.agent.id)).toThrow('belongs to another session')
      expect(ctx.jobs.kill(jobB, agentB.agent.id)).toBe('requested')

      const refreshCount = refreshes.length
      offChanges()
      ctx.jobs.start(pendingJob('owned-a-after-dispose', agentA.agent))
      expect(refreshes).toHaveLength(refreshCount)

      ctx.jobs.kill(jobA, agentA.agent.id)
      ctx.jobs.kill(jobB2, agentB.agent.id)
      ctx.jobs.kill(unowned, agentA.agent.id)
    } finally {
      offChanges()
      offController()
      await agentB.handle.dispose()
      await agentA.handle.dispose()
    }
  })

  it('serializes real rapid recompositions and leaves the last successful selection authoritative', async () => {
    const created = await createTuiAgent(ctx, workspace)
    const queue = new SessionPresetQueue()
    try {
      const selections = ['minimal', 'ptc', 'standard'].map(id => queue.run(created.agent.id, async () => {
        const preset = await ctx.agentPresets.recompose(created.agent.ctx, id)
        created.agent.session.append('agent-preset/selected', { agentPreset: preset.id })
        return preset.id
      }))

      await expect(Promise.all(selections)).resolves.toEqual(['minimal', 'ptc', 'standard'])
      expect(ctx.agentPresets.composedPreset(created.agent.ctx)).toBe('standard')
      expect(recordedPreset(created.agent.session.header, created.agent.session.snapshotEvents())).toBe('standard')
      expect(commandNames(ctx, created.agent)).toEqual(expect.arrayContaining(['compact', 'plan']))
      expect(toolNames(ctx, created.agent)).not.toContain('schedule_create')
    } finally {
      await created.handle.dispose()
    }
  })

  it('leaves composition and log unchanged when a preset is invalid', async () => {
    const created = await createTuiAgent(ctx, workspace)
    try {
      const toolsBefore = toolNames(ctx, created.agent)
      const commandsBefore = commandNames(ctx, created.agent)
      const eventsBefore = created.agent.session.snapshotEvents().length

      await expect(ctx.agentPresets.recompose(created.agent.ctx, 'missing-preset')).rejects.toThrow()

      expect(toolNames(ctx, created.agent)).toEqual(toolsBefore)
      expect(commandNames(ctx, created.agent)).toEqual(commandsBefore)
      expect(created.agent.session.snapshotEvents()).toHaveLength(eventsBefore)
      expect(ctx.agentPresets.composedPreset(created.agent.ctx)).toBe(created.presetId)
    } finally {
      await created.handle.dispose()
    }
  })

  it('resumes the newest logged selection with its real catalog and prompt composition', async () => {
    const created = await createTuiAgent(ctx, workspace)
    const sessionId = created.agent.id
    const selected = await ctx.agentPresets.recompose(created.agent.ctx, 'minimal')
    created.agent.session.append('agent-preset/selected', { agentPreset: selected.id })
    expect(await ctx.sessions.flush(created.agent.session)).toBe(true)
    await created.handle.dispose()

    const snapshot = await readTuiSession(ctx.sessionQuery, sessionId)
    const recorded = recordedPreset(snapshot.session, snapshot.events)
    const preset = await resolveTuiPreset(ctx, recorded)
    const resumed = await ctx.agents.resume({
      resumeSessionId: SessionId(String(sessionId)),
      setup: async (agentCtx) => {
        if (preset.kind === 'preset') await preset.service.mount(agentCtx, preset.id)
      },
    })
    try {
      expect(recorded).toBe('minimal')
      expect(ctx.agentPresets.composedPreset(resumed.agent.ctx)).toBe('minimal')
      expect(commandNames(ctx, resumed.agent)).not.toEqual(expect.arrayContaining(['compact', 'plan']))
      expect(await skillNames(ctx, resumed.agent, workspace)).not.toContain(localSkill)
      const assembly = await ctx.systemPrompt.assemble({ scope: resumed.agent })
      expect(assembly.sections[0]?.text).toBe('You are a helpful software engineer assistant.')
    } finally {
      await resumed.dispose()
    }
  })

  it('migrates a metadata-free old session onto the resolved default and records that fallback', async () => {
    const oldSessionId = SessionId('tui-old-session-without-preset')
    const old = await ctx.agents.create({ sessionId: oldSessionId, meta: { cwd: workspace } })
    appendCompletedTurn(old.agent)
    expect(await ctx.sessions.flush(old.agent.session)).toBe(true)
    await old.dispose()

    const snapshot = await readTuiSession(ctx.sessionQuery, oldSessionId)
    expect(recordedPreset(snapshot.session, snapshot.events)).toBeUndefined()
    const preset = await resolveTuiPreset(ctx)
    const resumed = await ctx.agents.resume({
      resumeSessionId: oldSessionId,
      setup: async (agentCtx) => {
        if (preset.kind === 'preset') await preset.service.mount(agentCtx, preset.id)
      },
    })
    try {
      if (preset.kind === 'preset') {
        resumed.agent.session.append('agent-preset/selected', { agentPreset: preset.id })
        expect(ctx.agentPresets.composedPreset(resumed.agent.ctx)).toBe(preset.id)
        expect(recordedPreset(resumed.agent.session.header, resumed.agent.session.snapshotEvents())).toBe(preset.id)
      }
    } finally {
      await resumed.dispose()
    }
  })

  describe('preset selection boundaries', () => {
    let created: Awaited<ReturnType<typeof createTuiAgent>>
    beforeAll(async () => { created = await createTuiAgent(ctx, workspace, 'standard') })
    afterAll(async () => { await created.handle.dispose() })

    it('asks the roster to resolve its configured default', async () => {
      const resolve = vi.spyOn(ctx.agentPresets, 'resolve').mockResolvedValueOnce({ id: 'fixture-default' })
      try {
        const result = await resolveTuiPreset(ctx)
        expect(resolve).toHaveBeenCalledWith(undefined)
        expect(result).toMatchObject({ kind: 'preset', id: 'fixture-default' })
      } finally { resolve.mockRestore() }
    })

    function setup() {
      const select = vi.fn(async (_agent: Agent, id: string) => id)
      const saveDefault = vi.fn(async () => {})
      const options = {
        registry: { resolve: vi.fn(async () => ({ id: 'minimal' })), select },
        agent: created.agent,
        id: 'minimal', isCurrent: () => true, isBusy: () => false, isLocked: () => false, saveDefault,
      } satisfies Parameters<typeof applyTuiPreset>[0]
      return { options, select, saveDefault }
    }
    it('switches a blank session through select and saves the future default', async () => {
      const { options, select, saveDefault } = setup()
      await expect(applyTuiPreset(options)).resolves.toBe('switched')
      expect(select).toHaveBeenCalledExactlyOnceWith(options.agent, 'minimal')
      expect(saveDefault).toHaveBeenCalledExactlyOnceWith('minimal')
    })
    it('only saves the default for an already started session', async () => {
      const { options, select, saveDefault } = setup()
      options.isLocked = () => true
      await expect(applyTuiPreset(options)).resolves.toBe('saved-default')
      expect(select).not.toHaveBeenCalled()
      expect(saveDefault).toHaveBeenCalledWith('minimal')
    })
    it.each(['busy', 'stale'])('rejects %s before mutation', async kind => {
      const { options, select, saveDefault } = setup()
      options.isBusy = () => kind === 'busy'
      options.isCurrent = () => kind !== 'stale'
      await expect(applyTuiPreset(options)).rejects.toThrow()
      expect(select).not.toHaveBeenCalled()
      expect(saveDefault).not.toHaveBeenCalled()
    })
    it('checks ownership again after asynchronous resolution', async () => {
      const { options, select, saveDefault } = setup()
      let current = true
      options.isCurrent = () => current
      options.registry.resolve = vi.fn(async () => { current = false; return { id: 'minimal' } })
      await expect(applyTuiPreset(options)).rejects.toThrow('Session changed')
      expect(select).not.toHaveBeenCalled()
      expect(saveDefault).not.toHaveBeenCalled()
    })
    it('does not save a default when official selection fails', async () => {
      const { options, select, saveDefault } = setup()
      select.mockRejectedValueOnce(new Error('host rejected'))
      await expect(applyTuiPreset(options)).rejects.toThrow('host rejected')
      expect(saveDefault).not.toHaveBeenCalled()
    })
    it('reports partial success truthfully if persistence fails', async () => {
      const { options, saveDefault } = setup()
      saveDefault.mockRejectedValueOnce(new Error('read only'))
      await expect(applyTuiPreset(options)).rejects.toThrow('Preset applied, but default was not saved')
    })
  })
})
