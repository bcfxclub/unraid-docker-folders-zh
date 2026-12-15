/**
 * Compose Store - Manages Docker Compose stack state and operations
 */

import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { ComposeStack, ComposeStatus, ComposeImportResult, ComposeRemoveResult, ComposeFileVersion, ComposeFileVersionDetail, ComposeValidationError } from '@/types/compose';
import { useBackend } from '@/backends';
import { useDockerStore } from '@/stores/docker';
import { useFolderStore } from '@/stores/folders';

export interface StackActionStatus {
  kind: 'stop' | 'down' | 'remove';
  /** Set once it fails. Until then the action is still running. */
  error?: string;
}

/** The action's name for a failure line. One entry per kind, so a new kind fails type-check here. */
const STACK_ACTION_LABELS: Record<StackActionStatus['kind'], string> = {
  stop: '停止全部',
  down: '停止堆栈',
  remove: '移除堆栈',
};

export function stackActionLabel(kind: StackActionStatus['kind']): string {
  return STACK_ACTION_LABELS[kind];
}

/** What a stack's row or header says about a stop or down. */
export function stackActionText(status: StackActionStatus): string {
  if (status.error) return status.error;
  if (status.kind === 'remove') return '正在删除堆栈…';
  return status.kind === 'down' ? '正在移除…' : '正在停止…';
}

export const useComposeStore = defineStore('compose', () => {
  // State
  const stacks = ref<ComposeStack[]>([]);
  const status = ref<ComposeStatus>({
    compose_available: false,
    compose_version: null,
    compose_plugin_installed: false,
    management_enabled: false,
    compose_plugin_data_exists: false,
  });
  const loading = ref(false);
  const error = ref<string | null>(null);
  const installingBinary = ref(false);
  // Set when the install worked but the flash copy did not.
  const installWarning = ref<string | null>(null);
  // Whether Compose is reinstalled after a reboot, as the last install reported it. Null before an install.
  const installAutoInstall = ref<boolean | null>(null);
  const statusChecked = ref(false);
  let lastFetchTime = 0;
  const FETCH_DEBOUNCE_MS = 500;
  let initialLoadDone = false;

  // Getters
  const stackCount = computed(() => stacks.value.length);

  function getStackByProject(project: string) {
    return stacks.value.find((s) => s.project_name === project);
  }

  const composeAvailable = computed(() => status.value.compose_available);
  const managementEnabled = computed(() => status.value.management_enabled);
  const composePluginInstalled = computed(() => status.value.compose_plugin_installed);

  /**
   * Whether compose actions should be disabled.
   *
   * Compose buttons are rendered unconditionally and disabled when unusable,
   * rather than hidden until the status check resolves. Hiding them made the
   * toolbar and menus reflow a moment after load, which read as a blink.
   *
   * Disabled while the check is still in flight too, so an action cannot be
   * fired before we know whether it is supported.
   */
  const composeActionsDisabled = computed(
    () => !statusChecked.value || !status.value.management_enabled
  );

  /**
   * Why compose actions are disabled, for use as a button title.
   * Null when they are usable.
   */
  const composeDisabledReason = computed<string | null>(() => {
    if (!statusChecked.value) return '正在检查 Docker Compose 可用性...';
    if (!status.value.compose_available) return 'Docker Compose 未安装';
    if (status.value.compose_plugin_installed) {
      return '已禁用：已安装 Compose Manager 插件';
    }
    if (!status.value.management_enabled) return 'Compose 管理不可用';
    return null;
  });

  // Actions
  async function fetchStatus() {
    try {
      const { ok, data } = await useBackend().compose.status();
      if (ok) {
        status.value = data;
        statusChecked.value = true;
      }
    } catch (e) {
      console.error('Error fetching compose status:', e);
    }
  }

  async function fetchStacks(force = false) {
    const now = Date.now();
    if (!force && now - lastFetchTime < FETCH_DEBOUNCE_MS) {
      return;
    }
    lastFetchTime = now;

    if (!initialLoadDone) {
      loading.value = true;
    }
    error.value = null;

    try {
      const { ok, error: failure, data } = await useBackend().compose.list();

      if (!ok) {
        throw new Error(failure);
      }

      stacks.value = data.stacks || [];
      initialLoadDone = true;
    } catch (e) {
      error.value = e instanceof Error ? e.message : '未知错误';
      console.error('Error fetching compose stacks:', e);
    } finally {
      loading.value = false;
    }
  }

  async function installBinary(): Promise<boolean> {
    installingBinary.value = true;
    installWarning.value = null;
    installAutoInstall.value = null;
    error.value = null;

    try {
      const { ok, data } = await useBackend().compose.installBinary();

      if (!ok) {
        throw new Error(data.message || '安装 Docker Compose 失败');
      }

      status.value = data.status as ComposeStatus;
      installWarning.value = data.warning ?? null;
      installAutoInstall.value = data.auto_install ?? null;
      return true;
    } catch (e) {
      error.value = e instanceof Error ? e.message : '未知错误';
      console.error('Error installing compose binary:', e);
      return false;
    } finally {
      installingBinary.value = false;
    }
  }

  async function stackUp(project: string, forceRecreate = false): Promise<{ success: boolean; output?: string; error?: string }> {
    try {
      const { ok, data } = await useBackend().compose.stackAction(project, 'up', { force_recreate: forceRecreate });

      if (!ok) {
        throw new Error(data.message || '启动堆栈失败');
      }

      await fetchStacks(true);
      return data;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '未知错误';
      console.error('Error starting stack:', e);
      return { success: false, error: msg };
    }
  }

  async function stackDown(project: string): Promise<{ success: boolean; output?: string; error?: string }> {
    try {
      const { ok, data } = await useBackend().compose.stackAction(project, 'down');

      if (!ok) {
        throw new Error(data.message || '停止堆栈失败');
      }

      await fetchStacks(true);
      return data;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '未知错误';
      console.error('Error stopping stack:', e);
      return { success: false, error: msg };
    }
  }

  async function stackStop(project: string): Promise<{ success: boolean; output?: string; error?: string }> {
    try {
      const { ok, data } = await useBackend().compose.stackAction(project, 'stop');

      if (!ok) {
        throw new Error(data.message || '停止堆栈失败');
      }

      await fetchStacks(true);
      return data;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '未知错误';
      console.error('Error stopping stack:', e);
      return { success: false, error: msg };
    }
  }

  /**
   * Stop and down run without a progress modal, so their state lives here,
   * where the stacks pane row and the folder header both show it. While one
   * runs the stack's actions are disabled, so a second click can't start an
   * overlapping call. A failure stays until the next action on that stack.
   */
  const stackActionStatus = ref(new Map<string, StackActionStatus>());

  function isStackBusy(project: string): boolean {
    const status = stackActionStatus.value.get(project);
    return !!status && status.error === undefined;
  }

  /** Compose is unavailable for this stack, or a stop or down is running on it. */
  function stackActionsDisabled(project: string): boolean {
    return composeActionsDisabled.value || isStackBusy(project);
  }

  /** Why stackActionsDisabled is true, for a button's title. */
  function stackDisabledReason(project: string): string | undefined {
    const status = stackActionStatus.value.get(project);
    if (status && isStackBusy(project)) return stackActionText(status);
    return composeDisabledReason.value ?? undefined;
  }

  /** Drop an old failure. Never clears a stop or down still running. */
  function clearStackStatus(project: string) {
    if (!isStackBusy(project)) stackActionStatus.value.delete(project);
  }

  async function runStackAction(project: string, kind: 'stop' | 'down') {
    if (isStackBusy(project)) return;
    stackActionStatus.value.set(project, { kind });
    let result: { success: boolean; error?: string } = { success: false };
    try {
      result = await (kind === 'down' ? stackDown : stackStop)(project);
      await Promise.all([useDockerStore().fetchContainers(), useFolderStore().fetchFolders()]);
    } finally {
      if (result.success) stackActionStatus.value.delete(project);
      else stackActionStatus.value.set(project, { kind, error: result.error || '失败' });
    }
  }

  /**
   * Remove a stack from the plugin. Containers are never touched, and the
   * backend refuses while they exist. Progress and failure show on the stack's
   * row, the way a stop or down does.
   */
  async function removeStack(project: string, deleteFiles: boolean): Promise<ComposeRemoveResult | null> {
    if (isStackBusy(project)) return null;
    stackActionStatus.value.set(project, { kind: 'remove' });
    let result: ComposeRemoveResult | null = null;
    let failure = 'Failed';
    try {
      const response = await useBackend().compose.remove(project, { delete_files: deleteFiles });
      if (response.ok) {
        result = response.data as ComposeRemoveResult;
        await Promise.all([fetchStacks(true), useDockerStore().fetchContainers(), useFolderStore().fetchFolders()]);
      } else {
        failure = response.data?.message || response.error || failure;
      }
    } catch (e) {
      failure = e instanceof Error ? e.message : failure;
      console.error('Error removing stack:', e);
    } finally {
      if (result) stackActionStatus.value.delete(project);
      else stackActionStatus.value.set(project, { kind: 'remove', error: failure });
    }
    return result;
  }

  async function stackRestart(project: string): Promise<{ success: boolean; output?: string; error?: string }> {
    try {
      const { ok, data } = await useBackend().compose.stackAction(project, 'restart');

      if (!ok) {
        throw new Error(data.message || '重启堆栈失败');
      }

      await fetchStacks(true);
      return data;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '未知错误';
      console.error('Error restarting stack:', e);
      return { success: false, error: msg };
    }
  }

  // Note: pulling a stack's images goes through the streaming endpoint
  // (api/compose-stream.php) via ComposeProgressModal, not through a store
  // action — a bare await gave no sign anything was happening.

  async function validateCompose(
    project: string,
    content?: string,
  ): Promise<{ success: boolean; errors: ComposeValidationError[]; output?: string }> {
    try {
      const { ok, error: failure, data } = await useBackend().compose.validate(project, content);
      // A validation failure answers 200 with `success: false`, so a non-ok
      // here means the request itself failed and there is nothing to report
      // line by line.
      if (!ok && !Array.isArray(data.errors)) {
        return { success: false, errors: [{ line: 1, message: failure ?? '请求失败' }] };
      }
      return {
        success: !!data.success,
        errors: Array.isArray(data.errors) ? data.errors : [],
        output: data.output,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : '未知错误';
      return { success: false, errors: [{ line: 1, message: msg }] };
    }
  }

  async function getComposeFile(project: string): Promise<{ content: string | null; path: string | null; error?: string }> {
    try {
      const { ok, data } = await useBackend().compose.getFile(project);

      if (!ok) {
        return { content: null, path: null, error: data.message };
      }

      return { content: data.content ?? null, path: data.path ?? null };
    } catch (e) {
      return { content: null, path: null, error: e instanceof Error ? e.message : '未知错误' };
    }
  }

  async function saveComposeFile(project: string, content: string): Promise<boolean> {
    try {
      const { ok, data } = await useBackend().compose.saveFile(project, { content });

      if (!ok) {
        throw new Error(data.message || '保存 Compose 文件失败');
      }

      return true;
    } catch (e) {
      console.error('Error saving compose file:', e);
      return false;
    }
  }

  async function getEnvFile(project: string): Promise<{ content: string | null; path: string | null; error?: string }> {
    try {
      const { ok, data } = await useBackend().compose.getEnv(project);

      if (!ok) {
        return { content: null, path: null, error: data.message };
      }

      return { content: data.content ?? null, path: data.path ?? null };
    } catch (e) {
      return { content: null, path: null, error: e instanceof Error ? e.message : '未知错误' };
    }
  }

  async function saveEnvFile(project: string, content: string): Promise<boolean> {
    try {
      const { ok, data } = await useBackend().compose.saveEnv(project, { content });

      if (!ok) {
        throw new Error(data.message || '保存 env 文件失败');
      }

      return true;
    } catch (e) {
      console.error('Error saving env file:', e);
      return false;
    }
  }

  async function setEnvPath(project: string, path: string): Promise<boolean> {
    try {
      const { ok } = await useBackend().compose.setEnvPath(project, { path });

      if (!ok) {
        throw new Error('设置 env 文件路径失败');
      }

      await fetchStacks(true);
      return true;
    } catch (e) {
      console.error('Error setting env path:', e);
      return false;
    }
  }

  async function setAutostart(project: string, enabled: boolean, forceRecreate = false): Promise<boolean> {
    try {
      const { ok } = await useBackend().compose.setAutostart(project, {
        enabled,
        force_recreate: forceRecreate,
      });

      if (!ok) {
        throw new Error('设置自动启动失败');
      }

      // Update local state
      const stack = stacks.value.find((s) => s.project_name === project);
      if (stack) {
        stack.autostart = enabled;
        stack.autostart_force_recreate = forceRecreate;
      }

      return true;
    } catch (e) {
      console.error('Error setting autostart:', e);
      return false;
    }
  }

  async function getLogs(project: string, tail = 100): Promise<{ output: string; error?: string }> {
    try {
      const { ok, error: failure, data } = await useBackend().compose.logs(project, tail);
      if (!ok) {
        return { output: '', error: failure };
      }
      return { output: data.output || '', error: data.error || undefined };
    } catch (e) {
      return { output: '', error: e instanceof Error ? e.message : '未知错误' };
    }
  }

  async function importFromComposePlugin(): Promise<ComposeImportResult> {
    loading.value = true;
    error.value = null;

    try {
      const { ok, error: failure, data } = await useBackend().compose.importStacks({});

      if (!ok) {
        throw new Error(failure);
      }

      const result = data as unknown as ComposeImportResult;

      // Refresh stacks and status
      await Promise.all([fetchStacks(true), fetchStatus()]);

      return result;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '未知错误';
      error.value = msg;
      console.error('Error importing from compose plugin:', e);
      return {
        success: false,
        stacks_imported: 0,
        stacks_skipped: 0,
        errors: [msg],
      };
    } finally {
      loading.value = false;
    }
  }

  async function createStack(
    projectName: string,
    composeContent: string,
    envContent: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { ok, data } = await useBackend().compose.create({
        project_name: projectName,
        compose_content: composeContent,
        env_content: envContent,
      });
      if (!ok) {
        return { success: false, error: data.message || '创建堆栈失败' };
      }

      // Refresh stacks and folders
      await Promise.all([fetchStacks(true), fetchStatus()]);
      return { success: true };
    } catch (e) {
      const msg = e instanceof Error ? e.message : '未知错误';
      return { success: false, error: msg };
    }
  }

  async function getFileVersions(
    project: string,
    fileType: 'compose' | 'env' = 'compose',
  ): Promise<{ versions: ComposeFileVersion[] }> {
    try {
      const { data } = await useBackend().compose.fileVersions(project, fileType);
      return { versions: data.versions || [] };
    } catch (e) {
      console.error('Error fetching file versions:', e);
      return { versions: [] };
    }
  }

  async function getFileVersionContent(
    project: string,
    versionId: number,
  ): Promise<{ version: ComposeFileVersionDetail | null; error?: string }> {
    try {
      const { ok, data } = await useBackend().compose.fileVersion(project, versionId);
      if (!ok) {
        return { version: null, error: data.message };
      }
      return { version: data.version ?? null };
    } catch (e) {
      return { version: null, error: e instanceof Error ? e.message : '未知错误' };
    }
  }

  async function restoreFileVersion(project: string, versionId: number): Promise<boolean> {
    try {
      const { ok } = await useBackend().compose.restoreVersion(project, { version_id: versionId });
      return ok;
    } catch (e) {
      console.error('Error restoring file version:', e);
      return false;
    }
  }

  return {
    // State
    stacks,
    status,
    loading,
    error,
    installingBinary,
    installWarning,
    installAutoInstall,

    // Getters
    stackCount,
    getStackByProject,
    composeAvailable,
    managementEnabled,
    composePluginInstalled,
    statusChecked,
    composeActionsDisabled,
    composeDisabledReason,

    // Actions
    fetchStatus,
    fetchStacks,
    installBinary,
    createStack,
    stackUp,
    stackDown,
    removeStack,
    stackStop,
    stackActionStatus,
    isStackBusy,
    stackActionsDisabled,
    stackDisabledReason,
    clearStackStatus,
    runStackAction,
    stackRestart,
    validateCompose,
    getComposeFile,
    saveComposeFile,
    getEnvFile,
    saveEnvFile,
    setEnvPath,
    setAutostart,
    getLogs,
    importFromComposePlugin,
    getFileVersions,
    getFileVersionContent,
    restoreFileVersion,
  };
});
