import { describe, it, expect, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import ComposeSetupBanner from '../ComposeSetupBanner.vue';
import { useComposeStore } from '@/stores/compose';

let pinia: Pinia;

describe('ComposeSetupBanner', () => {
  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
  });

  it('tells the user Compose comes back after a reboot and that Settings turns it off', () => {
    const compose = useComposeStore();
    compose.statusChecked = true;
    compose.status = { ...compose.status, compose_available: false };

    const wrapper = mount(ComposeSetupBanner, { global: { plugins: [pinia] } });
    const note = wrapper.find('[data-testid="compose-reboot-note"]');
    expect(note.exists()).toBe(true);
    expect(note.text()).toBe(
      '安装时还会在闪存盘上保存一份副本（约 65 MB），重启后自动重新安装 Compose，除非你已在设置中关闭该功能。'
    );
  });

  it('shows the flash copy warning after an install that worked without a copy', () => {
    const compose = useComposeStore();
    compose.statusChecked = true;
    compose.status = { ...compose.status, compose_available: true };
    compose.installWarning = 'Docker Compose is installed, but the copy on the flash drive failed, so it is downloaded again at boot.';

    const wrapper = mount(ComposeSetupBanner, { global: { plugins: [pinia] } });
    expect(wrapper.find('[data-testid="compose-install-warning"]').text()).toContain('flash drive failed');
  });

  it.each([
    ['never set, so the install turned it on', true, '重启后会重新安装 Compose'],
    ['already on', true, '重启后会重新安装 Compose'],
    ['explicitly off', false, '不会在重启后重新安装 Compose'],
  ])('says what the install did when the setting was %s', (_name, autoInstall, text) => {
    const compose = useComposeStore();
    compose.installAutoInstall = autoInstall;
    const wrapper = mount(ComposeSetupBanner, { global: { plugins: [pinia] } });
    expect(wrapper.find('[data-testid="compose-install-note"]').text()).toContain(text);
  });

  it('shows no install note before an install', () => {
    const wrapper = mount(ComposeSetupBanner, { global: { plugins: [pinia] } });
    expect(wrapper.find('[data-testid="compose-install-note"]').exists()).toBe(false);
  });

  it('shows no warning when there is none', () => {
    const wrapper = mount(ComposeSetupBanner, { global: { plugins: [pinia] } });
    expect(wrapper.find('[data-testid="compose-install-warning"]').exists()).toBe(false);
  });

  it('shows no install banner, and so no note, once Compose is installed', () => {
    const compose = useComposeStore();
    compose.statusChecked = true;
    compose.status = { ...compose.status, compose_available: true };

    const wrapper = mount(ComposeSetupBanner, { global: { plugins: [pinia] } });
    expect(wrapper.find('[data-testid="compose-reboot-note"]').exists()).toBe(false);
  });

  it('explains the migration path while Compose Manager is installed', () => {
    const compose = useComposeStore();
    compose.status = { ...compose.status, compose_plugin_installed: true };

    const wrapper = mount(ComposeSetupBanner, { global: { plugins: [pinia] } });
    expect(wrapper.find('[data-testid="compose-plugin-note"]').text()).toBe(
      '已安装 Compose Manager 插件，堆栈在此为只读模式。如需在 Docker Folders 中管理堆栈，请移除 Compose Manager 插件，堆栈文件会保留在闪存盘上。然后选择导入堆栈。'
    );
  });

  it('says the import adopts stacks in place', () => {
    const compose = useComposeStore();
    compose.status = { ...compose.status, compose_plugin_installed: false, compose_plugin_data_exists: true };

    const wrapper = mount(ComposeSetupBanner, { global: { plugins: [pinia] } });
    expect(wrapper.find('[data-testid="compose-import-note"]').text()).toContain('堆栈将原地纳入管理，不会复制任何文件');
  });
});
