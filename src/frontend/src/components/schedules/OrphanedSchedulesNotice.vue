<template>
  <!-- Container schedules whose container is gone (#62). Shown only when
       Docker answered and listed no such container; a stopped container is
       still listed, so it never lands here. -->
  <div
    v-if="scheduleStore.orphans.length"
    data-testid="orphaned-schedules-notice"
    class="flex items-center gap-3 px-3 py-2 mb-4 rounded border border-border bg-bg text-sm"
  >
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-warning shrink-0"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
    <span class="flex-1 min-w-0 text-xs text-text-secondary">
      <span class="text-warning">{{ count }} 个孤立计划任务：</span>
      对应容器已不存在。计划任务过一段时间会自行关闭{{
        settingsStore.schedulesReenableOnReturn
          ? '，容器回来后会重新开启。'
          : '，并保持关闭，直到你手动重新开启。'
      }}
    </span>
    <button class="nav-btn shrink-0" data-testid="orphaned-schedules-details" @click="openDetails">详情</button>
  </div>

  <BaseModal :is-open="open" max-width="560px" @close="close">
    <div class="flex justify-between items-center p-4 sm:p-6 border-b border-border">
      <h2 class="text-xl font-semibold text-text m-0">孤立计划任务</h2>
      <button class="icon-btn icon-btn-round text-text-secondary hover:text-text" aria-label="关闭" @click="close">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
      </button>
    </div>

    <div class="p-4 sm:p-6 flex flex-col gap-3">
      <p class="text-sm text-text-secondary m-0">
        这些计划任务指向 Docker 已不再列出的容器。删除计划任务也会删除其运行历史，磁盘上的备份存档会保留。你自己停用的计划任务会保持关闭，即使容器回来也不会自动开启。
      </p>
      <div class="flex flex-col gap-2 max-h-[360px] overflow-auto" data-testid="orphaned-schedules-list">
        <section
          v-for="g in groups"
          :key="g.target"
          class="rounded border border-border"
          data-testid="orphaned-group"
        >
          <header class="flex items-center gap-2 p-2 border-b border-border bg-bg">
            <span class="text-sm font-semibold text-warning truncate" data-testid="orphaned-group-name">{{ g.target }}</span>
            <span class="text-xs text-text-secondary shrink-0">{{ plural(g.items.length) }}</span>
            <span class="ml-auto flex gap-1 shrink-0">
              <button
                v-if="g.disableIds.length"
                class="icon-btn text-text-secondary hover:text-text"
                :disabled="busy"
                :class="{ 'opacity-50 cursor-not-allowed': busy }"
                :aria-label="g.anyOn ? `停用 ${g.target} 的全部计划任务` : `保持 ${g.target} 的全部计划任务关闭`"
                :title="g.anyOn ? '全部停用' : '全部保持关闭'"
                data-testid="orphaned-group-disable"
                @click="disable(g.disableIds)"
              >
                <IconPause :size="14" />
              </button>
              <button
                class="icon-btn text-text-secondary hover:text-error"
                :disabled="busy"
                :class="{ 'opacity-50 cursor-not-allowed': busy }"
                :aria-label="`删除 ${g.target} 的全部计划任务`"
                title="全部删除"
                data-testid="orphaned-group-delete"
                @click="askDelete(g.allIds, `${g.target} 的全部 ${g.items.length} 个计划任务`)"
              >
                <IconTrash :size="14" />
              </button>
            </span>
          </header>
          <ul class="m-0 p-0 list-none">
            <li
              v-for="o in g.items"
              :key="o.id"
              class="flex items-center gap-2 p-2 text-xs border-b border-border last:border-b-0"
              data-testid="orphaned-row"
            >
              <span class="text-text truncate">{{ o.name }}</span>
              <span class="text-text-secondary shrink-0">{{ SCHEDULE_ACTION_LABELS[o.action] }}</span>
              <span class="shrink-0" :class="o.enabled ? 'text-success' : 'text-text-secondary'" data-testid="orphaned-row-state">{{ stateLabel(o) }}</span>
              <span class="ml-auto flex gap-1 shrink-0">
                <button
                  v-if="canDisable(o)"
                  class="icon-btn text-text-secondary hover:text-text"
                  :disabled="busy"
                  :class="{ 'opacity-50 cursor-not-allowed': busy }"
                  :aria-label="o.enabled ? `停用 ${rowName(o)}` : `保持 ${rowName(o)} 关闭`"
                  :title="o.enabled ? '停用' : '保持关闭'"
                  data-testid="orphaned-row-disable"
                  @click="disable([o.id])"
                >
                  <IconPause :size="14" />
                </button>
                <button
                  class="icon-btn text-text-secondary hover:text-error"
                  :disabled="busy"
                  :class="{ 'opacity-50 cursor-not-allowed': busy }"
                  :aria-label="`删除 ${rowName(o)}`"
                  title="删除"
                  data-testid="orphaned-row-delete"
                  @click="askDelete([o.id], `计划任务「${rowName(o)}」`)"
                >
                  <IconTrash :size="14" />
                </button>
              </span>
            </li>
          </ul>
        </section>
      </div>
      <p v-if="failure" class="text-xs text-error m-0" data-testid="orphaned-failure">{{ failure }}</p>
    </div>

    <div class="flex justify-end gap-2 p-4 sm:p-6 pt-4 border-t border-border">
      <button class="nav-btn" @click="close">关闭</button>
      <button
        class="nav-btn warning"
        :disabled="busy"
        :class="{ 'opacity-50 cursor-not-allowed': busy }"
        data-testid="orphaned-schedules-confirm"
        @click="askDelete(scheduleStore.orphans.map((o) => o.id), `全部 ${count} 个孤立计划任务`)"
      >
        全部删除（{{ count }}）
      </button>
    </div>
  </BaseModal>

  <ConfirmModal
    :is-open="pendingDelete !== null"
    title="删除孤立计划任务"
    :message="`删除${pendingDelete?.what ?? ''}？这也会删除运行历史，磁盘上的备份存档会保留。`"
    confirm-label="删除"
    variant="danger"
    @confirm="doDelete"
    @cancel="pendingDelete = null"
  />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import BaseModal from '@/components/BaseModal.vue';
import ConfirmModal from '@/components/ConfirmModal.vue';
import IconPause from '@/components/icons/IconPause.vue';
import IconTrash from '@/components/icons/IconTrash.vue';
import { useScheduleStore } from '@/stores/schedules';
import { useSettingsStore } from '@/stores/settings';
import { DISABLED_REASON_TEXT, SCHEDULE_ACTION_LABELS } from '@/types/schedule';
import type { OrphanedSchedule } from '@/types/schedule';

const scheduleStore = useScheduleStore();
const settingsStore = useSettingsStore();
const open = ref(false);
const busy = ref(false);
const failure = ref<string | null>(null);
const pendingDelete = ref<{ ids: number[]; what: string } | null>(null);
const count = computed(() => scheduleStore.orphans.length);

const plural = (n: number) => `${n} 个计划任务`;

/**
 * On, or off only until its container returns. Disabling the second kind
 * pins it off, so it stays off even if the re-enable setting is turned on.
 */
const canDisable = (o: OrphanedSchedule) => o.enabled || o.disabled_reason === 'container_missing';

/** The name a screen reader hears for a row; same fallback as ContainerDetails. */
const rowName = (o: OrphanedSchedule) => o.name || '此计划任务';

/** Orphans grouped by the missing container, in first-seen order. */
const groups = computed(() => {
  const byTarget = new Map<string, OrphanedSchedule[]>();
  for (const o of scheduleStore.orphans) {
    const list = byTarget.get(o.target_id);
    if (list) list.push(o);
    else byTarget.set(o.target_id, [o]);
  }
  return [...byTarget].map(([target, items]) => ({
    target,
    items,
    allIds: items.map((o) => o.id),
    disableIds: items.filter(canDisable).map((o) => o.id),
    anyOn: items.some((o) => o.enabled),
  }));
});

function stateLabel(o: OrphanedSchedule): string {
  if (o.enabled) return '开启';
  const text = o.disabled_reason ? DISABLED_REASON_TEXT[o.disabled_reason] : undefined;
  return text ? `关闭：${text}` : '关闭';
}

function openDetails() {
  failure.value = null;
  open.value = true;
}

function close() {
  open.value = false;
  failure.value = null;
  pendingDelete.value = null;
}

async function run(action: () => Promise<{ success: boolean; error?: string }>, fallback: string) {
  busy.value = true;
  failure.value = null;
  // On success the store's action has refetched what changed.
  const result = await action();
  if (!result.success) failure.value = result.error ?? fallback;
  busy.value = false;
}

function disable(ids: number[]) {
  // Refetch the orphans here too: the schedules watcher fires only when the
  // store's own refetch succeeds, and a row left "On" would offer Disable again.
  return run(async () => {
    const result = await scheduleStore.bulkSetEnabled(ids.map((id) => ({ id, enabled: false, pin: true })));
    if (result.success) await scheduleStore.fetchOrphans();
    return result;
  }, '无法停用计划任务');
}

function askDelete(ids: number[], what: string) {
  pendingDelete.value = { ids, what };
}

async function doDelete() {
  const pending = pendingDelete.value;
  pendingDelete.value = null;
  if (pending) await run(() => scheduleStore.removeOrphans(pending.ids), '无法删除计划任务');
}

// Nothing left to show: close the popup.
watch(count, (n) => {
  if (n === 0 && open.value) close();
});

// A schedule list refetch (live update, create, delete) is the cue that the
// answer may have changed.
watch(() => scheduleStore.schedules, () => void scheduleStore.fetchOrphans(), { immediate: true });
</script>
