import { describe, it, expect, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import ContainerCard from '../ContainerCard.vue';
import IconGlobe from '@/components/icons/IconGlobe.vue';
import { makeContainer } from '@/test/fixtures';
import type { Container } from '@/stores/docker';
import { QUICK_ACTION_USAGE_KEY, recordQuickAction, setChosenQuickActions } from '@/utils/quickActions';

function mountCard(container: Partial<Container> = {}, view: 'grid' | 'list' = 'grid') {
  return mount(ContainerCard, {
    props: { container: makeContainer(container), view },
    global: { plugins: [createPinia()], stubs: { Teleport: true } },
  });
}

const quickLabels = (w: ReturnType<typeof mountCard>) =>
  w.findAll('[data-quick-action]').map((b) => b.attributes('aria-label'));

describe('ContainerCard quick actions', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
  });

  it('first use shows Edit, Stop and Logs, named after the container', () => {
    const w = mountCard({ name: 'web' });
    expect(quickLabels(w)).toEqual(['编辑 web', '停止 web', '日志 web']);
  });

  it('first use on a stopped container shows Start in the same slot', () => {
    const w = mountCard({ name: 'web', state: 'exited' });
    expect(quickLabels(w)).toEqual(['编辑 web', '启动 web', '日志 web']);
  });

  it('greys out a slot that does not fit the container instead of filling it', async () => {
    setChosenQuickActions(['restart', 'console', 'schedules']);
    for (const view of ['grid', 'list'] as const) {
      const w = mountCard({ name: 'web', state: 'exited' }, view);
      expect(quickLabels(w)).toEqual(['重启 web（不可用）', '控制台 web（不可用）', '计划任务 web']);
      const restart = w.get('[data-unavailable]');
      expect(restart.element.tagName).toBe('SPAN');
      expect(restart.attributes('title')).toBe('重启：仅在容器运行时可用。');
      expect(restart.classes()).toEqual(expect.arrayContaining(['opacity-30', 'w-8', 'h-8']));
      await restart.trigger('click');
      expect(w.text()).not.toContain('重启容器');
      expect(localStorage.getItem(QUICK_ACTION_USAGE_KEY)).toBeNull();
    }
  });

  it('the kebab keeps an unavailable slot at the top, disabled, with the reason', async () => {
    setChosenQuickActions(['restart', 'console', 'logs']);
    const w = mountCard({ name: 'web', state: 'exited' });
    await w.findAll('button').find((b) => b.attributes('title') === '更多操作')!.trigger('click');
    const top = w.findAll('.kebab-menu-item:not([aria-haspopup])');
    expect(top.map((el) => el.text().trim())).toEqual(['重启', '控制台', '日志']);
    expect(top[0].attributes('disabled')).toBeDefined();
    expect(top[0].attributes('title')).toBe('仅在容器运行时可用。');
    expect(top[2].attributes('disabled')).toBeUndefined();
  });

  it('greys out Edit with the reason when the container cannot be edited', () => {
    const w = mountCard({ name: 'web', managed: null, labels: {} });
    const edit = w.get('[data-unavailable]');
    expect(edit.attributes('aria-label')).toBe('编辑 web（不可用）');
    expect(edit.attributes('title')).toMatch(/^Edit: Only available for containers that Unraid manages/);
  });

  it('clicking a quick button does not reorder the buttons', async () => {
    const w = mountCard({ name: 'web' });
    for (let i = 0; i < 3; i++) await w.get('[data-quick-action][aria-label="日志 web"]').trigger('click');
    expect(quickLabels(w)).toEqual(['编辑 web', '停止 web', '日志 web']);
  });

  it('a used action takes the slot of the one it pushes out, in the buttons and the kebab', async () => {
    recordQuickAction('schedules');
    const w = mountCard({ name: 'web' });
    expect(quickLabels(w)).toEqual(['编辑 web', '停止 web', '计划任务 web']);
    await w.findAll('button').find((b) => b.attributes('title') === '更多操作')!.trigger('click');
    expect(w.findAll('.kebab-menu-item:not([aria-haspopup])').map((el) => el.text().trim())).toEqual(['编辑', '停止', '计划任务']);
  });

  it('puts Remove and Adopt before the WebUI globe, the quick buttons and Autostart', () => {
    for (const view of ['grid', 'list'] as const) {
      // Stopped and unmanaged: Remove and Adopt show.
      const w = mountCard({ name: 'web', state: 'exited', managed: null }, view);
      const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      const remove = w.get('[title="Remove"]').element;
      const adopt = w.get('[title^="纳入 Unraid 管理"]').element;
      const fixed = [
        w.findComponent(IconGlobe).element.parentElement!,
        w.get('[data-quick-action]').element,
        w.get('[title^="Autostart"]').element,
      ];
      for (const el of fixed) {
        expect(before(remove, el)).toBe(true);
        expect(before(adopt, el)).toBe(true);
      }
    }
  });

  it('shows the same three buttons in a list row, hidden below sm', () => {
    const w = mountCard({ name: 'web' }, 'list');
    expect(quickLabels(w)).toEqual(['编辑 web', '停止 web', '日志 web']);
    expect(w.findAll('[data-quick-action]').every((b) => b.classes().includes('hidden') && b.classes().includes('sm:flex'))).toBe(true);
  });

  it('shows no quick buttons while an action runs', () => {
    for (const view of ['grid', 'list'] as const) {
      const w = mount(ContainerCard, {
        props: { container: makeContainer({ name: 'web' }), view, actionInProgress: 'stop' },
        global: { plugins: [createPinia()], stubs: { Teleport: true } },
      });
      expect(w.findAll('[data-quick-action]')).toHaveLength(0);
    }
  });

  it('shows three buttons at most', () => {
    expect(mountCard().findAll('[data-quick-action]')).toHaveLength(3);
  });

  it('keeps the WebUI button beside the three, not among them', () => {
    const w = mountCard({ name: 'web', webui: 'http://[IP]:[PORT:80]/' });
    const webui = w.get('a[title="打开 WebUI"]');
    expect(webui.attributes('data-quick-action')).toBeUndefined();
    expect(w.findAll('[data-quick-action]')).toHaveLength(3);
    setChosenQuickActions([]);
    expect(mountCard({ name: 'web', webui: 'http://[IP]:[PORT:80]/' }).find('a[title="打开 WebUI"]').exists()).toBe(true);
  });

  it('a chosen set replaces the automatic slots, and greys out Console on a stopped container', () => {
    setChosenQuickActions(['console', 'schedules']);
    expect(quickLabels(mountCard({ name: 'web', state: 'exited' }))).toEqual(['控制台 web（不可用）', '计划任务 web']);
    expect(quickLabels(mountCard({ name: 'web', state: 'running' }))).toEqual(['控制台 web', '计划任务 web']);
  });

  it('an empty chosen set shows no quick buttons', () => {
    setChosenQuickActions([]);
    expect(mountCard().findAll('[data-quick-action]')).toHaveLength(0);
  });

  it('clicking a quick button counts it and emits the action', async () => {
    setChosenQuickActions(['schedules']);
    const w = mountCard({ name: 'web' });
    await w.get('[data-quick-action]').trigger('click');
    expect(w.emitted('schedules')![0]).toEqual(['container', 'web']);
    expect(JSON.parse(localStorage.getItem(QUICK_ACTION_USAGE_KEY)!)).toEqual({ schedules: 1 });
  });

  it('the kebab lists the same three slots first, then a divider, then the submenus', async () => {
    const w = mountCard({ name: 'web' });
    await w.findAll('button').find((b) => b.attributes('title') === '更多操作')!.trigger('click');
    const top = w.findAll('.kebab-menu-item:not([aria-haspopup])').map((el) => el.text().trim());
    expect(top).toEqual(['编辑', '停止', '日志']);
    const dropdown = w.get('.kebab-menu-item').element.parentElement!;
    const kinds = [...dropdown.children].map((el) => (el.tagName === 'HR' ? 'hr' : el.hasAttribute('aria-haspopup') ? 'parent' : 'item'));
    expect(kinds.join(' ')).toBe('item item item hr parent parent parent parent');
  });

  it('lists no action twice across the top and the submenus', async () => {
    const w = mountCard({ name: 'web' });
    await w.findAll('button').find((b) => b.attributes('title') === '更多操作')!.trigger('click');
    const labels = w.findAll('.kebab-menu-item:not([aria-haspopup])').map((el) => el.text().trim());
    for (const parent of w.findAll('button[aria-haspopup="menu"]').map((el) => el.text().trim())) {
      await w.findAll('button[aria-haspopup="menu"]').find((el) => el.text().trim() === parent)!.trigger('click');
      labels.push(...w.get('[role="menu"]').findAll('.kebab-menu-item').map((el) => el.text().trim()));
    }
    expect(labels.filter((l) => l === '编辑' || l === '日志' || l === '重启' || l === '停止')).toHaveLength(4);
    expect(labels).toContain('控制台');
  });

  it('the kebab follows the ranking: a used action moves to the top', async () => {
    setChosenQuickActions(['schedules']);
    const w = mountCard({ name: 'web' });
    await w.findAll('button').find((b) => b.attributes('title') === '更多操作')!.trigger('click');
    expect(w.findAll('.kebab-menu-item:not([aria-haspopup])').map((el) => el.text().trim())).toEqual(['计划任务']);
  });

  it('clicking Stop asks to confirm, and counts only once confirmed', async () => {
    const w = mountCard({ name: 'web' });
    await w.get('[data-quick-action][aria-label="停止 web"]').trigger('click');
    expect(w.text()).toContain('停止容器');
    expect(localStorage.getItem(QUICK_ACTION_USAGE_KEY)).toBeNull();
    await w.findAll('button').find((b) => b.text() === '停止')!.trigger('click');
    expect(w.emitted('stop')![0]).toEqual(['abc123']);
    expect(JSON.parse(localStorage.getItem(QUICK_ACTION_USAGE_KEY)!)).toEqual({ 'start-stop': 1 });
  });

  it('cancelling the Restart dialog does not count it', async () => {
    setChosenQuickActions(['restart']);
    const w = mountCard({ name: 'web' });
    await w.get('[data-quick-action][aria-label="重启 web"]').trigger('click');
    await w.findAll('button').find((b) => b.text() === '取消')!.trigger('click');
    expect(w.emitted('restart')).toBeUndefined();
    expect(localStorage.getItem(QUICK_ACTION_USAGE_KEY)).toBeNull();
  });

  it('clicking Start emits start', async () => {
    const w = mountCard({ name: 'web', state: 'exited' });
    await w.get('[data-quick-action][aria-label="启动 web"]').trigger('click');
    expect(w.emitted('start')![0]).toEqual(['abc123']);
  });

  it('clicking Restart asks to confirm', async () => {
    setChosenQuickActions(['restart']);
    const w = mountCard({ name: 'web' });
    await w.get('[data-quick-action][aria-label="重启 web"]').trigger('click');
    expect(w.text()).toContain('重启容器');
    await w.findAll('button').find((b) => b.text() === '重启')!.trigger('click');
    expect(JSON.parse(localStorage.getItem(QUICK_ACTION_USAGE_KEY)!)).toEqual({ restart: 1 });
  });

  it('keeps every action in the kebab, with the picker entry', async () => {
    const w = mountCard();
    await w.findAll('button').find((b) => b.attributes('title') === '更多操作')!.trigger('click');
    const parent = (label: string) => w.findAll('button[aria-haspopup="menu"]').find((el) => el.text().trim() === label)!;
    // Logs is a top action; Console is below the divider, in Actions.
    expect(w.findAll('.kebab-menu-item:not([aria-haspopup])').map((el) => el.text().trim())).toContain('日志');
    await parent('操作').trigger('click');
    expect(w.find('[role="menu"]').text()).toContain('控制台');
    await parent('选项').trigger('click');
    expect(w.find('[role="menu"]').text()).toContain('快捷操作');
  });

  it('counts a kebab pick too', async () => {
    const w = mountCard();
    await w.findAll('button').find((b) => b.attributes('title') === '更多操作')!.trigger('click');
    await w.findAll('button[aria-haspopup="menu"]').find((el) => el.text().trim() === '选项')!.trigger('click');
    const item = w.findAll('.kebab-menu-item').find((el) => el.text() === '计划任务')!;
    await item.trigger('click');
    expect(JSON.parse(localStorage.getItem(QUICK_ACTION_USAGE_KEY)!)).toEqual({ schedules: 1 });
  });
});
