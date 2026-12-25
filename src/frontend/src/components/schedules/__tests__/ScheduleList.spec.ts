import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import ScheduleList from '../ScheduleList.vue';
import { useScheduleStore } from '@/stores/schedules';
import type { ScheduleRunnerState } from '@/types/schedule';
import { makeSchedule } from '@/test/fixtures';

function freshRunner(overrides: Partial<ScheduleRunnerState> = {}): ScheduleRunnerState {
  return {
    last_tick: Math.floor(Date.now() / 1000) - 30,
    stale: false,
    stale_after: 300,
    cron_installed: true,
    repaired: false,
    ...overrides,
  };
}

// BaseModal teleports into #unraid-docker-folders-modern, so the markup never
// lands inside the wrapper. Every DOM assertion reads that root instead.
const APP_ROOT = 'unraid-docker-folders-modern';

function rootText(): string {
  return document.getElementById(APP_ROOT)?.textContent ?? '';
}

function rootQuery<T extends Element>(selector: string): T | null {
  return document.getElementById(APP_ROOT)?.querySelector<T>(selector) ?? null;
}

function mountList(runner: ScheduleRunnerState | null, schedules = [makeSchedule()]) {
  const store = useScheduleStore();
  store.schedules = schedules;
  store.runner = runner;
  // onMounted only fetches when the list is empty, but keep the network out
  // of every case.
  store.fetchSchedules = vi.fn().mockResolvedValue(undefined);

  const wrapper: VueWrapper = mount(ScheduleList, {
    props: { isOpen: true, targetType: 'container', targetId: 'plex' },
    attachTo: document.body,
  });

  return { wrapper, store };
}

describe('ScheduleList runner warning', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    document.body.innerHTML = '';
    const root = document.createElement('div');
    root.id = APP_ROOT;
    document.body.appendChild(root);
  });

  it('stays quiet while the runner is ticking', () => {
    const { wrapper } = mountList(freshRunner());

    expect(rootText()).not.toContain('计划任务未运行');
    wrapper.unmount();
  });

  it('warns when the heartbeat has gone stale', () => {
    const { wrapper } = mountList(freshRunner({ stale: true, last_tick: Math.floor(Date.now() / 1000) - 900 }));

    expect(rootText()).toContain('计划任务未运行');
    expect(rootText()).toContain('计划任务运行器上次运行时间为');
    wrapper.unmount();
  });

  it('warns when the cron entry is missing outright', () => {
    const { wrapper } = mountList(freshRunner({ cron_installed: false, stale: true, last_tick: null }));

    expect(rootText()).toContain('运行计划任务的 Cron 条目已缺失，且无法重新安装。');
    wrapper.unmount();
  });

  it('stays quiet before the first response arrives', () => {
    // A null runner means "not known yet", not "broken". Warning here would
    // flash on every open of the modal.
    const { wrapper } = mountList(null);

    expect(rootText()).not.toContain('计划任务未运行');
    wrapper.unmount();
  });

  it('stays quiet when nothing is enabled', () => {
    // No enabled schedule means the cron entry is correctly absent, so the
    // stale heartbeat is expected rather than a fault.
    const { wrapper } = mountList(
      freshRunner({ cron_installed: false, stale: true, last_tick: null }),
      [makeSchedule({ enabled: false })],
    );

    expect(rootText()).not.toContain('计划任务未运行');
    wrapper.unmount();
  });

  it('offers no button, because the server repairs the entry itself', () => {
    const { wrapper } = mountList(freshRunner({ cron_installed: false, stale: true, last_tick: null }));

    const buttons = Array.from(document.getElementById(APP_ROOT)!.querySelectorAll('button'));
    expect(buttons.some((b) => (b.textContent ?? '').includes('重新安装'))).toBe(false);
    wrapper.unmount();
  });

  it('reports a repair and looks again after the next cron boundary', async () => {
    vi.useFakeTimers();
    const { wrapper, store } = mountList(
      freshRunner({ cron_installed: true, repaired: true, stale: true, last_tick: null }),
    );

    expect(rootText()).toContain('计划任务运行器已重新安装');
    expect(rootText()).toContain('现已恢复');
    expect(store.fetchSchedules).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(71000);
    expect(store.fetchSchedules).toHaveBeenCalledWith(true);

    wrapper.unmount();
    vi.useRealTimers();
  });
});

describe('ScheduleList Run now', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    document.body.innerHTML = '';
    const root = document.createElement('div');
    root.id = APP_ROOT;
    document.body.appendChild(root);
  });

  it('asks before running, instead of acting on the click', async () => {
    const { wrapper, store } = mountList(freshRunner());
    store.runScheduleNow = vi.fn().mockResolvedValue({ success: true });

    rootQuery<HTMLButtonElement>('button[aria-label="立即运行"]')!.click();
    await wrapper.vm.$nextTick();

    expect(store.runScheduleNow).not.toHaveBeenCalled();
    expect(rootText()).toContain('立即运行计划任务');
    expect(rootText()).toContain('这将对 container plex 执行restart操作。');
    wrapper.unmount();
  });

  it('runs the schedule once the user confirms', async () => {
    const { wrapper, store } = mountList(freshRunner());
    store.runScheduleNow = vi.fn().mockResolvedValue({ success: true });

    rootQuery<HTMLButtonElement>('button[aria-label="立即运行"]')!.click();
    await wrapper.vm.$nextTick();
    const confirm = wrapper.findAllComponents({ name: 'ConfirmModal' })
      .find((c) => c.props('title') === '立即运行计划任务');
    expect(confirm).toBeTruthy();
    confirm!.vm.$emit('confirm');
    await wrapper.vm.$nextTick();

    expect(store.runScheduleNow).toHaveBeenCalledWith(1);
    wrapper.unmount();
  });
});

describe('ScheduleList disabled marker (#62)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    document.body.innerHTML = '';
    const root = document.createElement('div');
    root.id = APP_ROOT;
    document.body.appendChild(root);
  });

  it('marks a schedule switched off because its container is missing', () => {
    const { wrapper } = mountList(freshRunner(), [makeSchedule({ enabled: false, disabled_reason: 'container_missing' })]);
    expect(rootQuery('[data-testid="schedule-disabled-reason"]')?.textContent).toContain('已停用：容器已不存在');
    wrapper.unmount();
  });

  it('marks repeated failures and shows the last error', () => {
    const { wrapper } = mountList(freshRunner(), [
      makeSchedule({ enabled: false, disabled_reason: 'repeated_failures', last_run_status: 'error', last_run_message: 'boom' }),
    ]);
    const text = rootQuery('[data-testid="schedule-disabled-reason"]')?.textContent ?? '';
    expect(text).toContain('已停用：连续失败 3 次');
    expect(text).toContain('boom');
    wrapper.unmount();
  });

  it('shows no marker for a schedule the user switched off', () => {
    const { wrapper } = mountList(freshRunner(), [makeSchedule({ enabled: false, disabled_reason: null })]);
    expect(rootQuery('[data-testid="schedule-disabled-reason"]')).toBeNull();
    wrapper.unmount();
  });
});
