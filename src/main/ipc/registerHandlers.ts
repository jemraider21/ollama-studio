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
  SystemdOllamaAction,
  TrafficLogEntry
} from '@shared/types/server';
import type {
  RemoteOllamaReleaseAsset,
  RuntimeDownloadProgress,
  ThemePreset
} from '@shared/types/settings';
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
  maskLaunchEnv,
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
import {
  controlSystemdOllama,
  getSystemdOllamaStatus,
  OllamaDaemonManager
} from '../ollama/daemonManager';
import { detectLocalOllama, startLocalOllama } from '../ollama/discovery';
import { PullQueueManager } from '../ollama/pullQueue';
import { OllamaRuntimeManager } from '../ollama/runtimeManager';
import { ProviderRegistry } from '../providers/registry';
import { InspectingProxyServer } from '../proxy/inspectingProxy';
import { ActivityLogger, inferOllamaLogLevel } from '../server/activityLogger';
import { ConfigStore } from '../storage/configStore';
import { SecretStore } from '../storage/secretStore';
import { SettingsStore, type AppSettingsPatch } from '../storage/settingsStore';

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
  const activityLogger = new ActivityLogger();
  const chatStreamManager = new ChatStreamManager(chatStore, configStore, activityLogger);
  const projectStore = new ProjectStore();
  const harnessRegistry = new HarnessRegistry();
  const ptyManager = new PtySessionManager();
  const inspectingProxy = new InspectingProxyServer();
  const daemonManager = new OllamaDaemonManager();
  const settingsStore = new SettingsStore();
  const runtimeManager = new OllamaRuntimeManager();

  runtimeManager.subscribeProgress((progress: RuntimeDownloadProgress) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('runtime:downloadProgress', progress);
      }
    }
  });

  activityLogger.log({
    category: 'ollama',
    level: 'info',
    message:
      'Ollama Studio Developer Log ready — streaming requests, responses, debug payloads, VRAM snapshots, and Ollama server logs.'
  });

  app.on('before-quit', () => {
    ptyManager.killAll();
    activityLogger.dispose();
    void inspectingProxy.stop();
    if (daemonManager.getState().config.stopOnStudioQuit) {
      void daemonManager.stopManaged();
    }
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
          category: 'request',
          level: 'debug',
          model: entry.model,
          message: `→ [Proxy] ${entry.method} ${entry.path}${entry.model ? ` (model=${entry.model})` : ''}`,
          payloadLabel: 'HTTP Request',
          payload: {
            method: entry.method,
            path: entry.path,
            targetUrl: entry.targetUrl,
            headers: entry.requestHeaders,
            body: (() => {
              if (!entry.requestBody) return null;
              try {
                return JSON.parse(entry.requestBody) as unknown;
              } catch {
                return entry.requestBody;
              }
            })()
          }
        });
      } else if (entry.status === 'completed') {
        const tokPart =
          entry.promptTokens !== null || entry.completionTokens !== null
            ? ` | ${entry.promptTokens ?? 0}→${entry.completionTokens ?? 0} tok`
            : '';
        const ttftPart = entry.ttftMs !== null ? ` | TTFT ${entry.ttftMs}ms` : '';
        activityLogger.log({
          category: 'response',
          level: 'success',
          model: entry.model,
          message: `← [Proxy] ${entry.statusCode ?? 200} ${entry.method} ${entry.path} (${entry.latencyMs ?? 0}ms${ttftPart}${tokPart})`,
          payloadLabel: 'HTTP Response Preview',
          payload: entry.responsePreview || {
            statusCode: entry.statusCode,
            latencyMs: entry.latencyMs,
            ttftMs: entry.ttftMs,
            promptTokens: entry.promptTokens,
            completionTokens: entry.completionTokens
          }
        });
      } else if (entry.status === 'error') {
        activityLogger.log({
          category: 'response',
          level: 'error',
          model: entry.model,
          message: `✕ [Proxy] ${entry.statusCode ?? 'ERR'} ${entry.method} ${entry.path}: ${entry.error ?? 'Upstream error'}`,
          payloadLabel: 'Error Details',
          payload: {
            statusCode: entry.statusCode,
            error: entry.error,
            responsePreview: entry.responsePreview || null
          }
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
    if (event.type === 'error') {
      activityLogger.log({
        category: 'response',
        level: 'error',
        model: event.metrics?.modelId ?? null,
        message: `✕ Chat error (${event.metrics?.modelId ?? 'model'}): ${event.error ?? 'Stream failed'}`
      });
    } else if (event.type === 'aborted') {
      activityLogger.log({
        category: 'response',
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
      const target = normalizeHostUrl(hostUrl);
      activityLogger.log({
        category: 'request',
        level: 'debug',
        model: modelName,
        message: `POST ${target}/api/generate — loading "${modelName}" with model defaults`,
        payloadLabel: 'Ollama Load Request',
        payload: { model: modelName, prompt: '', stream: false }
      });
      try {
        await loadOllamaModelDefault(modelName, hostUrl, findHostHeaders(hostUrl));
        const running = await listRunningOllamaModels(hostUrl, findHostHeaders(hostUrl)).catch(
          () => []
        );
        const snap = running.find((r) => r.name === modelName || r.model === modelName);
        activityLogger.log({
          category: 'model',
          level: 'success',
          model: modelName,
          message: `Loaded "${modelName}" in ${Math.round(performance.now() - started)}ms${snap?.context_length ? ` | active ctx=${snap.context_length.toLocaleString()}` : ''}`,
          payloadLabel: snap ? '/api/ps Runtime Snapshot' : undefined,
          payload: snap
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
      const target = normalizeHostUrl(hostUrl);
      activityLogger.log({
        category: 'request',
        level: 'debug',
        model: modelName,
        message: `POST ${target}/api/generate — ejecting "${modelName}" (keep_alive=0)`,
        payloadLabel: 'Ollama Unload Request',
        payload: { model: modelName, prompt: '', keep_alive: 0, stream: false }
      });
      await unloadOllamaModel(modelName, hostUrl, findHostHeaders(hostUrl));
      activityLogger.log({
        category: 'model',
        level: 'success',
        model: modelName,
        message: `Ejected "${modelName}" from VRAM/RAM`
      });
    }
  );

  ipcMain.handle('ollama:loadTunedModel', async (_event, input: LoadTunedModelInput) => {
    const started = performance.now();
    const target = normalizeHostUrl(input.hostUrl);
    activityLogger.log({
      category: 'request',
      level: 'debug',
      model: input.modelName,
      message: `POST ${target}/api/generate — reloading "${input.modelName}" (num_ctx=${input.tuning.numCtx}, keep_alive=${input.tuning.keepAlive})`,
      payloadLabel: 'Ollama Tuning Request',
      payload: {
        model: input.modelName,
        keep_alive: input.tuning.keepAlive,
        options: input.tuning
      }
    });
    try {
      await loadOllamaModelWithTuning(input, findHostHeaders(input.hostUrl));
      const running = await listRunningOllamaModels(
        input.hostUrl,
        findHostHeaders(input.hostUrl)
      ).catch(() => []);
      const snap = running.find(
        (r) => r.name === input.modelName || r.model === input.modelName
      );
      activityLogger.log({
        category: 'model',
        level: 'success',
        model: input.modelName,
        message: `Reloaded "${input.modelName}" in ${Math.round(performance.now() - started)}ms | active ctx=${(snap?.context_length ?? input.tuning.numCtx).toLocaleString()}`,
        payloadLabel: snap ? '/api/ps Runtime Snapshot' : undefined,
        payload: snap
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
    const target = normalizeHostUrl(input.hostUrl);
    activityLogger.log({
      category: 'request',
      level: 'debug',
      model: input.newModelName,
      message: `POST ${target}/api/create — creating zero-copy variant "${input.newModelName}" from "${input.baseModel}"`,
      payloadLabel: 'Ollama /api/create Payload',
      payload: {
        model: input.newModelName,
        from: input.baseModel,
        parameters: input.tuning
      }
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

  ipcMain.handle('chat:sendMessage', (_event, input: SendChatMessageInput) =>
    chatStreamManager.sendMessage(input)
  );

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
      level: 'debug',
      model: input.modelId || null,
      message: `Launching ${harness.name} ($ ${spec.command} ${spec.args.join(' ')}) in ${ctx.projectDir}${ctx.modelTuning?.numCtx ? ` | ctx=${ctx.modelTuning.numCtx.toLocaleString()}` : ''}`,
      payloadLabel: 'Harness Launch Spec',
      payload: {
        command: spec.command,
        args: spec.args,
        cwd: spec.cwd,
        provider: ctx.providerName,
        modelId: input.modelId || null,
        resolvedNumCtx: ctx.modelTuning?.numCtx ?? null,
        env: maskLaunchEnv(spec.env)
      }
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

  ipcMain.handle('daemon:startManaged', async () => {
    const appSettings = settingsStore.getSettings();
    const resolved = await runtimeManager.resolveRuntimeBinary(
      appSettings.ollama.activeRuntimeId
    );
    return daemonManager.startManaged({
      binaryPath: resolved.binaryPath,
      libDir: resolved.libDir,
      engineSettings: {
        ...appSettings.ollama,
        enableDebugLogs:
          appSettings.ollama.enableDebugLogs ||
          appSettings.developer.enableOllamaDebugLogs
      }
    });
  });

  ipcMain.handle('daemon:stopManaged', () => daemonManager.stopManaged());

  ipcMain.handle('daemon:getSystemdStatus', () => getSystemdOllamaStatus());

  ipcMain.handle(
    'daemon:controlSystemd',
    async (_event, action: SystemdOllamaAction) => {
      const result = await controlSystemdOllama(action);
      activityLogger.log({
        category: 'ollama',
        level: result.ok ? 'success' : 'warn',
        message: `[systemd] systemctl ${action} ollama.service — ${result.message}`
      });
      return result;
    }
  );

  ipcMain.handle('activity:getState', () => activityLogger.getState());
  ipcMain.handle('activity:clear', () => activityLogger.clear());
  ipcMain.handle('activity:setSystemTail', (_event, enabled: boolean) =>
    enabled
      ? activityLogger.startSystemOllamaTail()
      : activityLogger.stopSystemOllamaTail()
  );

  // Phase 5: Application Settings, Appearance Studio & Ollama Runtime Manager
  ipcMain.handle('settings:get', () => settingsStore.getSettings());
  ipcMain.handle('settings:save', (_event, patch: AppSettingsPatch) =>
    settingsStore.saveSettings(patch)
  );
  ipcMain.handle('settings:reset', () => settingsStore.resetSettings());
  ipcMain.handle('settings:saveCustomTheme', (_event, preset: ThemePreset) =>
    settingsStore.saveCustomTheme(preset)
  );
  ipcMain.handle('settings:deleteCustomTheme', (_event, themeId: string) =>
    settingsStore.deleteCustomTheme(themeId)
  );

  ipcMain.handle('runtime:listInstalled', () => runtimeManager.listInstalledRuntimes());
  ipcMain.handle('runtime:listRemote', (_event, includePrereleases?: boolean) =>
    runtimeManager.listRemoteReleases(Boolean(includePrereleases))
  );
  ipcMain.handle(
    'runtime:download',
    async (_event, asset: RemoteOllamaReleaseAsset) => {
      activityLogger.log({
        category: 'ollama',
        level: 'info',
        message: `Downloading Ollama runtime ${asset.tagName} (${asset.flavorLabel})...`
      });
      try {
        const installed = await runtimeManager.downloadAndInstallRuntime(asset);
        activityLogger.log({
          category: 'ollama',
          level: 'success',
          message: `Installed Ollama runtime ${installed.name} at ${installed.binaryPath}`
        });
        return installed;
      } catch (err) {
        activityLogger.log({
          category: 'ollama',
          level: 'error',
          message: `Runtime download failed (${asset.tagName}): ${err instanceof Error ? err.message : 'Unknown error'}`
        });
        throw err;
      }
    }
  );
  ipcMain.handle('runtime:cancelDownload', (_event, id: string) => {
    runtimeManager.cancelDownload(id);
  });
  ipcMain.handle('runtime:uninstall', (_event, runtimeId: string) => {
    runtimeManager.uninstallRuntime(runtimeId);
    const cur = settingsStore.getSettings();
    if (cur.ollama.activeRuntimeId === runtimeId) {
      settingsStore.saveSettings({ ollama: { activeRuntimeId: 'system' } });
    }
    activityLogger.log({
      category: 'ollama',
      level: 'info',
      message: `Uninstalled Ollama runtime "${runtimeId}"`
    });
  });
}
