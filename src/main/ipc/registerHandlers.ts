import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import type {
  ChatStreamEvent,
  CreateChatSessionInput,
  SendChatMessageInput,
  UpdateChatSessionInput
} from '@shared/types/chat';
import type {
  HarnessLaunchContext,
  LaunchHarnessPtyInput,
  PtyStreamEvent,
  SaveCustomHarnessInput,
  SaveProjectWorkspaceInput
} from '@shared/types/harnesses';
import type { AppRuntimeInfo } from '@shared/types/ipc';
import type {
  CreateTunedModelInput,
  LoadTunedModelInput,
  OllamaHostProfile,
  PullJob
} from '@shared/types/ollama';
import type { ModelSearchQuery, SaveProviderInput } from '@shared/types/providers';
import type {
  ActivityStreamState,
  OllamaDaemonConfig,
  ProxyConfig,
  TrafficLogEntry
} from '@shared/types/server';
import { ChatStreamManager } from '../chat/streamEngine';
import { ChatStore } from '../db/chatStore';
import {
  FLATPAK_APP_ID,
  getFlatpakId,
  isRunningInFlatpak,
  resolveXdgPaths
} from '../env/runtime';
import { detectHardwareInfo } from '../hardware/detector';
import { ProjectStore } from '../harnesses/projectStore';
import { PtySessionManager } from '../harnesses/ptyManager';
import {
  buildHarnessLaunchSpec,
  HarnessRegistry,
  resolveHostBinaryPath
} from '../harnesses/registry';
import { getProjectGitStatus, listProjectFiles } from '../harnesses/workspaceInspector';
import {
  copyOllamaModel,
  createTunedOllamaModel,
  DEFAULT_OLLAMA_HOST,
  deleteOllamaModel,
  listOllamaModels,
  listRunningOllamaModels,
  loadOllamaModelDefault,
  loadOllamaModelWithTuning,
  normalizeHostUrl,
  pingOllamaHost,
  resolveEffectiveOllamaContextLength,
  showOllamaModel,
  unloadOllamaModel
} from '../ollama/client';
import { OllamaDaemonManager } from '../ollama/daemonManager';
import { detectLocalOllama, startLocalOllama } from '../ollama/discovery';
import { PullQueueManager } from '../ollama/pullQueue';
import { ProviderRegistry } from '../providers/registry';
import { InspectingProxyServer } from '../proxy/inspectingProxy';
import { ActivityLogger, inferOllamaLogLevel } from '../server/activityLogger';
import { ConfigStore } from '../storage/configStore';
import { SecretStore } from '../storage/secretStore';

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function registerIpcHandlers(): void {
  const secretStore = new SecretStore();
  const configStore = new ConfigStore(secretStore);
  const providerRegistry = new ProviderRegistry(configStore);
  const pullQueue = new PullQueueManager();
  const chatStore = new ChatStore();
  const chatStreamManager = new ChatStreamManager(chatStore, configStore);
  const projectStore = new ProjectStore();
  const harnessRegistry = new HarnessRegistry();
  const ptyManager = new PtySessionManager();
  const inspectingProxy = new InspectingProxyServer();
  const daemonManager = new OllamaDaemonManager();
  const activityLogger = new ActivityLogger();

  activityLogger.log({
    category: 'ollama',
    level: 'info',
    message: 'Ollama Studio runtime ready — model, chat, proxy, and harness activity will stream here.'
  });

  app.on('before-quit', () => {
    ptyManager.killAll();
    activityLogger.dispose();
    void inspectingProxy.stop();
    void daemonManager.stopManaged();
  });

  // Broadcast live activity logs to all renderer windows
  activityLogger.subscribe((state: ActivityStreamState) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('activity:updated', state);
      }
    }
  });

  // Mirror Studio-managed Ollama daemon stdout/stderr into live activity stream
  daemonManager.subscribeLogs((line) => {
    activityLogger.log({
      category: 'ollama',
      level: inferOllamaLogLevel(line),
      message: line
    });
  });

  // Track proxy request status transitions so each request logs cleanly on start and finish
  const seenProxyStatus = new Map<string, TrafficLogEntry['status']>();

  // Broadcast live traffic logs to all renderer windows
  inspectingProxy.subscribe((logs: TrafficLogEntry[]) => {
    for (const entry of logs) {
      const prev = seenProxyStatus.get(entry.id);
      if (prev === entry.status) continue;
      seenProxyStatus.set(entry.id, entry.status);
      if (entry.status === 'in-flight') {
        activityLogger.log({
          category: 'proxy',
          level: 'info',
          model: entry.model,
          message: `→ ${entry.method} ${entry.path}${entry.model ? ` (${entry.model})` : ''}`
        });
      } else if (entry.status === 'completed') {
        const tokPart =
          entry.promptTokens !== null || entry.completionTokens !== null
            ? ` · ${entry.promptTokens ?? 0}→${entry.completionTokens ?? 0} tok`
            : '';
        const ttftPart = entry.ttftMs !== null ? ` · TTFT ${entry.ttftMs}ms` : '';
        activityLogger.log({
          category: 'proxy',
          level: 'success',
          model: entry.model,
          message: `← ${entry.statusCode ?? 200} ${entry.method} ${entry.path} in ${entry.latencyMs ?? 0}ms${ttftPart}${tokPart}`
        });
      } else if (entry.status === 'error') {
        activityLogger.log({
          category: 'proxy',
          level: 'error',
          model: entry.model,
          message: `✕ ${entry.statusCode ?? 'ERR'} ${entry.method} ${entry.path}: ${entry.error ?? 'Upstream error'}`
        });
      }
    }
    if (seenProxyStatus.size > 400) {
      const activeIds = new Set(logs.map((l) => l.id));
      for (const id of seenProxyStatus.keys()) {
        if (!activeIds.has(id)) seenProxyStatus.delete(id);
      }
    }

    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('proxy:trafficUpdated', logs);
      }
    }
  });

  const buildLaunchContext = async (
    input: LaunchHarnessPtyInput
  ): Promise<HarnessLaunchContext> => {
    const project = projectStore.getProject(input.projectId);
    if (!project) {
      throw new Error(`Project "${input.projectId}" not found`);
    }

    const defaultOllama =
      configStore.listHosts().find((h) => h.isDefault)?.url ?? DEFAULT_OLLAMA_HOST;
    const proxyStatus = inspectingProxy.getStatus();
    const useProxyForOllama =
      proxyStatus.running && proxyStatus.config.routeHarnessesThroughProxy;

    if (input.providerId.startsWith('ollama-host:')) {
      const hostId = input.hostId ?? input.providerId.slice('ollama-host:'.length);
      const host = configStore.listHosts().find((h) => h.id === hostId);
      const directOllamaUrl = normalizeHostUrl(host?.url ?? defaultOllama);
      const effectiveOllamaUrl = useProxyForOllama
        ? normalizeHostUrl(proxyStatus.listenUrl)
        : directOllamaUrl;

      const resolvedNumCtx = input.modelId
        ? await resolveEffectiveOllamaContextLength(
            input.modelId,
            directOllamaUrl,
            host?.headers
          )
        : null;

      const effectiveTuning = resolvedNumCtx
        ? {
            ...(project.modelTuning ?? { keepAlive: '15m' }),
            numCtx: resolvedNumCtx
          }
        : project.modelTuning;

      return {
        projectId: project.id,
        projectDir: project.rootPath,
        harnessId: input.harnessId,
        providerId: input.providerId,
        providerName: useProxyForOllama
          ? `${host?.name ?? 'Local Ollama'} (via Proxy)`
          : (host?.name ?? 'Local Ollama'),
        providerType: 'ollama-host',
        baseUrl: `${effectiveOllamaUrl}/v1`,
        ollamaUrl: effectiveOllamaUrl,
        modelId: input.modelId,
        apiKey: null,
        modelTuning: effectiveTuning,
        extraEnv: project.extraEnv,
        configMode: project.configMode
      };
    }

    const provider = configStore
      .listProviders()
      .find((p) => p.id === input.providerId);
    if (!provider) {
      throw new Error(`Provider "${input.providerId}" not found`);
    }

    return {
      projectId: project.id,
      projectDir: project.rootPath,
      harnessId: input.harnessId,
      providerId: provider.id,
      providerName: provider.name,
      providerType: provider.type,
      baseUrl: (provider.baseUrl ?? '').replace(/\/+$/, ''),
      ollamaUrl: normalizeHostUrl(defaultOllama),
      modelId: input.modelId,
      apiKey: configStore.getProviderApiKey(provider.id),
      modelTuning: project.modelTuning,
      extraEnv: project.extraEnv,
      configMode: project.configMode
    };
  };

  // Broadcast live PTY stream output & exit events to all renderer windows
  ptyManager.subscribe((event: PtyStreamEvent) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('pty:event', event);
      }
    }
  });

  const findHostHeaders = (hostUrl?: string): Record<string, string> | undefined => {
    if (!hostUrl) return undefined;
    const normalized = hostUrl.trim().replace(/\/+$/, '');
    return configStore.listHosts().find((h) => h.url === normalized)?.headers;
  };

  // Broadcast live pull queue snapshots to all renderer windows
  pullQueue.subscribe((jobs: PullJob[]) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('ollama:pullJobsUpdated', jobs);
      }
    }
  });

  // Broadcast live chat stream deltas/events to all renderer windows
  chatStreamManager.subscribe((event: ChatStreamEvent) => {
    if (event.type === 'done' && event.metrics) {
      const m = event.metrics;
      activityLogger.log({
        category: 'chat',
        level: 'success',
        model: m.modelId ?? null,
        message: `Chat completed (${m.modelId ?? 'model'}): ${m.promptTokens ?? 0}→${m.completionTokens ?? 0} tok · ${m.tokensPerSec ?? 0} tok/s · TTFT ${m.ttftMs ?? 0}ms · ${m.totalDurationMs ?? 0}ms`
      });
    } else if (event.type === 'error') {
      activityLogger.log({
        category: 'chat',
        level: 'error',
        model: event.metrics?.modelId ?? null,
        message: `Chat error: ${event.error ?? 'Stream failed'}`
      });
    } else if (event.type === 'aborted') {
      activityLogger.log({
        category: 'chat',
        level: 'warn',
        model: event.metrics?.modelId ?? null,
        message: `Chat generation stopped by user (${event.metrics?.modelId ?? 'model'})`
      });
    }

    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('chat:streamEvent', event);
      }
    }
  });

  // Runtime & Hardware
  ipcMain.handle('app:getRuntimeInfo', (): AppRuntimeInfo => ({
    appVersion: app.getVersion(),
    appId: FLATPAK_APP_ID,
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    isFlatpak: isRunningInFlatpak(),
    flatpakId: getFlatpakId(),
    safeStorageAvailable: secretStore.isAvailable(),
    paths: resolveXdgPaths()
  }));

  ipcMain.handle('app:getHardwareInfo', (_event, refresh?: boolean) =>
    detectHardwareInfo(Boolean(refresh))
  );

  ipcMain.handle('app:openExternal', async (_event, url: string): Promise<void> => {
    if (!isAllowedExternalUrl(url)) {
      throw new Error('Blocked unsupported external URL scheme');
    }
    await shell.openExternal(url);
  });

  ipcMain.handle('clipboard:readText', async (): Promise<string> => clipboard.readText());
  ipcMain.handle('clipboard:writeText', (_event, text: string): void => {
    clipboard.writeText(text);
  });

  // Hosts & existing local Ollama discovery
  ipcMain.handle('hosts:list', () => configStore.listHosts());

  ipcMain.handle(
    'hosts:save',
    (_event, host: Omit<OllamaHostProfile, 'id'> & { id?: string }) =>
      configStore.saveHost(host)
  );

  ipcMain.handle('hosts:delete', (_event, hostId: string) =>
    configStore.deleteHost(hostId)
  );

  ipcMain.handle('app:pingOllama', (_event, hostUrl?: string) =>
    pingOllamaHost(hostUrl, findHostHeaders(hostUrl))
  );

  ipcMain.handle('ollama:detectLocal', () => detectLocalOllama());
  ipcMain.handle('ollama:startLocal', () => startLocalOllama());

  // Ollama Model Library & Runtime
  ipcMain.handle('ollama:listInstalledModels', async (_event, hostUrl?: string) => {
    const hardware = await detectHardwareInfo();
    return listOllamaModels(hardware, hostUrl, findHostHeaders(hostUrl));
  });

  ipcMain.handle(
    'ollama:showModel',
    (_event, modelName: string, hostUrl?: string) =>
      showOllamaModel(modelName, hostUrl, findHostHeaders(hostUrl))
  );

  ipcMain.handle('ollama:listRunningModels', (_event, hostUrl?: string) =>
    listRunningOllamaModels(hostUrl, findHostHeaders(hostUrl))
  );

  ipcMain.handle(
    'ollama:loadModel',
    async (_event, modelName: string, hostUrl?: string) => {
      const started = performance.now();
      activityLogger.log({
        category: 'model',
        level: 'info',
        model: modelName,
        message: `Loading "${modelName}" into memory with default parameters...`
      });
      try {
        await loadOllamaModelDefault(modelName, hostUrl, findHostHeaders(hostUrl));
        activityLogger.log({
          category: 'model',
          level: 'success',
          model: modelName,
          message: `Loaded "${modelName}" into memory in ${Math.round(performance.now() - started)}ms`
        });
      } catch (err) {
        activityLogger.log({
          category: 'model',
          level: 'error',
          model: modelName,
          message: `Failed to load "${modelName}": ${err instanceof Error ? err.message : 'Unknown error'}`
        });
        throw err;
      }
    }
  );

  ipcMain.handle(
    'ollama:unloadModel',
    async (_event, modelName: string, hostUrl?: string) => {
      activityLogger.log({
        category: 'model',
        level: 'info',
        model: modelName,
        message: `Ejecting "${modelName}" from VRAM/RAM...`
      });
      await unloadOllamaModel(modelName, hostUrl, findHostHeaders(hostUrl));
      activityLogger.log({
        category: 'model',
        level: 'success',
        model: modelName,
        message: `Ejected "${modelName}" from memory`
      });
    }
  );

  ipcMain.handle('ollama:loadTunedModel', async (_event, input: LoadTunedModelInput) => {
    const started = performance.now();
    activityLogger.log({
      category: 'model',
      level: 'info',
      model: input.modelName,
      message: `Reloading "${input.modelName}" (num_ctx=${input.tuning.numCtx}, keep_alive=${input.tuning.keepAlive}${input.tuning.numGpu !== null && input.tuning.numGpu !== undefined ? `, num_gpu=${input.tuning.numGpu}` : ''})...`
    });
    try {
      await loadOllamaModelWithTuning(input, findHostHeaders(input.hostUrl));
      activityLogger.log({
        category: 'model',
        level: 'success',
        model: input.modelName,
        message: `Reloaded "${input.modelName}" at ${input.tuning.numCtx.toLocaleString()} ctx in ${Math.round(performance.now() - started)}ms`
      });
    } catch (err) {
      activityLogger.log({
        category: 'model',
        level: 'error',
        model: input.modelName,
        message: `Failed to reload "${input.modelName}": ${err instanceof Error ? err.message : 'Unknown error'}`
      });
      throw err;
    }
  });

  ipcMain.handle('ollama:createTunedModel', async (_event, input: CreateTunedModelInput) => {
    activityLogger.log({
      category: 'model',
      level: 'info',
      model: input.newModelName,
      message: `Creating zero-copy tuned variant "${input.newModelName}" from "${input.baseModel}" (num_ctx=${input.tuning.numCtx})...`
    });
    try {
      const res = await createTunedOllamaModel(input, findHostHeaders(input.hostUrl));
      activityLogger.log({
        category: 'model',
        level: 'success',
        model: res.modelName,
        message: `Created tuned variant "${res.modelName}" (baked PARAMETER num_ctx ${input.tuning.numCtx})`
      });
      return res;
    } catch (err) {
      activityLogger.log({
        category: 'model',
        level: 'error',
        model: input.newModelName,
        message: `Failed to create tuned variant "${input.newModelName}": ${err instanceof Error ? err.message : 'Unknown error'}`
      });
      throw err;
    }
  });

  ipcMain.handle(
    'ollama:deleteModel',
    (_event, modelName: string, hostUrl?: string) =>
      deleteOllamaModel(modelName, hostUrl, findHostHeaders(hostUrl))
  );

  ipcMain.handle(
    'ollama:copyModel',
    (_event, source: string, destination: string, hostUrl?: string) =>
      copyOllamaModel(source, destination, hostUrl, findHostHeaders(hostUrl))
  );

  // Pull Queue
  ipcMain.handle(
    'ollama:startPull',
    (
      _event,
      input: { modelRef: string; hostId: string; hostUrl: string; providerId: string }
    ) =>
      pullQueue.startPull({
        ...input,
        headers: findHostHeaders(input.hostUrl)
      })
  );

  ipcMain.handle('ollama:cancelPull', (_event, jobId: string) => {
    pullQueue.cancelPull(jobId);
  });

  ipcMain.handle('ollama:listPullJobs', () => pullQueue.listJobs());

  ipcMain.handle('ollama:clearFinishedPullJobs', () => {
    pullQueue.clearFinishedJobs();
  });

  // Providers & Discovery
  ipcMain.handle('providers:list', () => configStore.listProviders());

  ipcMain.handle('providers:save', (_event, input: SaveProviderInput) =>
    configStore.saveProvider(input)
  );

  ipcMain.handle('providers:delete', (_event, providerId: string) =>
    configStore.deleteProvider(providerId)
  );

  ipcMain.handle('providers:test', (_event, providerId: string) =>
    providerRegistry.testProvider(providerId)
  );

  ipcMain.handle(
    'providers:search',
    async (_event, providerId: string, query: ModelSearchQuery) => {
      const hardware = await detectHardwareInfo();
      return providerRegistry.searchProvider(providerId, query, hardware);
    }
  );

  ipcMain.handle(
    'providers:getVariants',
    async (_event, providerId: string, modelId: string) => {
      const hardware = await detectHardwareInfo();
      return providerRegistry.getProviderVariants(providerId, modelId, hardware);
    }
  );

  // Unified Inference Model Picker
  ipcMain.handle(
    'models:listAllInference',
    async (_event, activeHostId?: string) => {
      const hardware = await detectHardwareInfo();
      return providerRegistry.listAllInferenceModels(hardware, activeHostId);
    }
  );

  // Phase 2: Chat Playground
  ipcMain.handle('chat:listSessions', (_event, search?: string) =>
    chatStore.listSessions(search)
  );

  ipcMain.handle('chat:createSession', (_event, input?: CreateChatSessionInput) =>
    chatStore.createSession(input)
  );

  ipcMain.handle('chat:getSession', (_event, sessionId: string) =>
    chatStore.getSession(sessionId)
  );

  ipcMain.handle(
    'chat:updateSession',
    (_event, sessionId: string, patch: UpdateChatSessionInput) =>
      chatStore.updateSession(sessionId, patch)
  );

  ipcMain.handle('chat:deleteSession', (_event, sessionId: string) =>
    chatStore.deleteSession(sessionId)
  );

  ipcMain.handle(
    'chat:branchSession',
    (_event, sessionId: string, upToMessageId: string) =>
      chatStore.branchSession(sessionId, upToMessageId)
  );

  ipcMain.handle(
    'chat:exportSession',
    (_event, sessionId: string, format: 'markdown' | 'json') =>
      chatStore.exportSession(sessionId, format)
  );

  ipcMain.handle('chat:sendMessage', (_event, input: SendChatMessageInput) => {
    activityLogger.log({
      category: 'chat',
      level: 'info',
      model: input.modelId,
      message: `Sending chat prompt to "${input.modelId}" (${input.providerId})`
    });
    return chatStreamManager.sendMessage(input);
  });

  ipcMain.handle('chat:stopStream', (_event, streamId: string) => {
    chatStreamManager.stopStream(streamId);
  });

  // Phase 3: Agent Harness Workspace (Projects, Adapters, Config Sync & Hybrid PTY)
  ipcMain.handle('dialog:pickDirectory', async (_event, defaultPath?: string) => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(win, {
      title: 'Select Project Directory',
      defaultPath: defaultPath || undefined,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('projects:list', () => projectStore.listProjects());

  ipcMain.handle('projects:save', (_event, input: SaveProjectWorkspaceInput) =>
    projectStore.saveProject(input)
  );

  ipcMain.handle('projects:delete', (_event, projectId: string) => {
    projectStore.deleteProject(projectId);
  });

  ipcMain.handle('projects:gitStatus', (_event, rootPath: string) =>
    getProjectGitStatus(rootPath)
  );

  ipcMain.handle(
    'projects:listFiles',
    (_event, rootPath: string, relativeSubdir?: string) =>
      listProjectFiles(rootPath, relativeSubdir)
  );

  ipcMain.handle('harnesses:list', () => harnessRegistry.listHarnesses());

  ipcMain.handle('harnesses:saveCustom', (_event, input: SaveCustomHarnessInput) =>
    harnessRegistry.saveCustomHarness(input)
  );

  ipcMain.handle('harnesses:deleteCustom', (_event, harnessId: string) => {
    harnessRegistry.deleteCustomHarness(harnessId);
  });

  ipcMain.handle('harnesses:detectHealth', (_event, harnessIds?: string[]) =>
    harnessRegistry.detectHealth(harnessIds)
  );

  ipcMain.handle(
    'harnesses:previewLaunch',
    async (_event, input: LaunchHarnessPtyInput) => {
      const ctx = await buildLaunchContext(input);
      return harnessRegistry.buildPreview(input.harnessId, ctx);
    }
  );

  ipcMain.handle(
    'harnesses:previewConfigSync',
    async (_event, input: LaunchHarnessPtyInput) => {
      const ctx = await buildLaunchContext(input);
      return harnessRegistry.previewProjectConfigSync(input.harnessId, ctx);
    }
  );

  ipcMain.handle(
    'harnesses:applyConfigSync',
    async (_event, input: LaunchHarnessPtyInput) => {
      const ctx = await buildLaunchContext(input);
      return harnessRegistry.applyProjectConfigSync(input.harnessId, ctx);
    }
  );

  ipcMain.handle('pty:launch', async (_event, input: LaunchHarnessPtyInput) => {
    const harness = harnessRegistry.getHarness(input.harnessId);
    if (!harness) {
      throw new Error(`Unknown harness "${input.harnessId}"`);
    }
    const ctx = await buildLaunchContext(input);
    const spec = buildHarnessLaunchSpec(harness, ctx);
    const resolvedBinary = await resolveHostBinaryPath(spec.command);
    if (resolvedBinary) {
      spec.command = resolvedBinary;
    }

    // Remember project's last-used harness & model automatically
    const project = projectStore.getProject(input.projectId);
    if (project) {
      projectStore.saveProject({
        id: project.id,
        name: project.name,
        kind: project.kind,
        rootPath: project.rootPath,
        defaultHarnessId: input.harnessId,
        defaultProviderId: input.providerId,
        defaultModelId: input.modelId,
        configMode: project.configMode,
        extraEnv: project.extraEnv
      });
    }

    activityLogger.log({
      category: 'harness',
      level: 'info',
      model: input.modelId || null,
      message: `Launching ${harness.name} in ${ctx.projectDir}${input.modelId ? ` with "${input.modelId}"` : ''}${ctx.modelTuning?.numCtx ? ` (${ctx.modelTuning.numCtx.toLocaleString()} ctx)` : ''}`
    });

    return ptyManager.launch({
      projectId: input.projectId,
      harnessId: harness.id,
      harnessName: harness.name,
      modelId: input.modelId,
      providerName: ctx.providerName,
      spec,
      cols: input.cols,
      rows: input.rows
    });
  });

  ipcMain.handle('pty:list', () => ptyManager.listSessions());

  ipcMain.handle('pty:write', (_event, sessionId: string, data: string) => {
    ptyManager.writeInput(sessionId, data);
  });

  ipcMain.handle(
    'pty:resize',
    (_event, sessionId: string, cols: number, rows: number) => {
      ptyManager.resize(sessionId, cols, rows);
    }
  );

  ipcMain.handle('pty:kill', (_event, sessionId: string) => {
    ptyManager.killSession(sessionId);
  });

  // Phase 4: Local Server, Inspecting Proxy & Ollama Daemon Manager
  ipcMain.handle('proxy:getStatus', () => inspectingProxy.getStatus());

  ipcMain.handle('proxy:updateConfig', (_event, patch: Partial<ProxyConfig>) =>
    inspectingProxy.updateConfig(patch)
  );

  ipcMain.handle('proxy:start', (_event, targetHostUrl?: string) =>
    inspectingProxy.start(targetHostUrl)
  );

  ipcMain.handle('proxy:stop', () => inspectingProxy.stop());

  ipcMain.handle('proxy:setTarget', (_event, targetHostUrl: string) =>
    inspectingProxy.setTargetHostUrl(targetHostUrl)
  );

  ipcMain.handle('proxy:listLogs', () => inspectingProxy.listLogs());

  ipcMain.handle('proxy:clearLogs', () => {
    inspectingProxy.clearLogs();
  });

  ipcMain.handle('daemon:getState', () => daemonManager.getState());

  ipcMain.handle('daemon:saveConfig', (_event, patch: Partial<OllamaDaemonConfig>) =>
    daemonManager.saveConfig(patch)
  );

  ipcMain.handle('daemon:startManaged', () => daemonManager.startManaged());

  ipcMain.handle('daemon:stopManaged', () => daemonManager.stopManaged());

  ipcMain.handle('activity:getState', () => activityLogger.getState());
  ipcMain.handle('activity:clear', () => activityLogger.clear());
  ipcMain.handle('activity:setSystemTail', (_event, enabled: boolean) =>
    enabled
      ? activityLogger.startSystemOllamaTail()
      : activityLogger.stopSystemOllamaTail()
  );
}
