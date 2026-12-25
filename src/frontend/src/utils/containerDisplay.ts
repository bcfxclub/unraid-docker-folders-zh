/**
 * Container display and hand-off helpers shared by the Folders page card and
 * the dashboard widget, so the two can never disagree about a container.
 */

import type { Container } from '@/stores/docker';

/**
 * The generic Docker whale, shown when a container's template names no icon.
 * BASE_URL differs between the dev server and the plugin path on Unraid, so the
 * URL has to be built rather than written as a literal.
 */
export const FALLBACK_CONTAINER_ICON = `${import.meta.env.BASE_URL}docker.svg`;

export interface ContainerStatus {
  /** Halo state class for ContainerIcon, e.g. `status-halo-success`. */
  halo: string;
  tooltip: string;
  /** Died on its own (isCrashedContainer), so the card can mark it. */
  crashed: boolean;
}

/**
 * The exit code in Docker's status line, "Exited (1) 12 hours ago" or
 * "Restarting (1) 5 seconds ago", or null when it has none. That line is the
 * only place the container list carries the code: /containers/json has no
 * ExitCode, and the inspect facts are cached per id, so they would go stale
 * on the next exit. A backend field would replace this one function.
 */
export function containerExitCode(container: Pick<Container, 'status'>): number | null {
  const match = /^(?:Exited|Restarting) \((-?\d+)\)/.exec(container.status ?? '');
  return match ? Number(match[1]) : null;
}

/**
 * The exit codes a `docker stop` gives: 0 for a clean exit, and 128 + the
 * signal for a process that died of it. 143 is SIGTERM, the default stop
 * signal, 137 SIGKILL after the stop timeout, and 130 / 131 SIGINT / SIGQUIT,
 * which some images set as STOPSIGNAL. 137 is also a kill for running out of
 * memory: the backends read State.OOMKilled for those (`oomKilled`). Docker
 * sets that when any process in the container ran out of memory during the
 * run, so a stop that timed out after a worker was killed for memory reads
 * as an out-of-memory crash too. An app that exits 1 from its own SIGTERM
 * handler still reads as a crash.
 */
// The backends' container watches keep the same set; stop-exit-codes.spec.ts
// in the plugin checks all three.
const STOP_EXIT_CODES = new Set([0, 130, 131, 137, 143]);

type CrashInput = Pick<Container, 'state' | 'status' | 'oomKilled' | 'processExited'>;
type StatusInput = CrashInput & Pick<Container, 'closedPorts' | 'unpublishedPorts'>;

/**
 * The process died on its own. Exited with a code no stop gives, or killed
 * for running out of memory; or restarting, which a restart policy only does
 * after an exit nobody asked for, so any code counts; or dead, which Docker
 * reports for a container it could not remove or clean up; or listed as
 * running after its process exited, which only the backends' container
 * watch can see. A container stopped from Unraid or `docker stop` is not one.
 */
export function isCrashedContainer(container: CrashInput): boolean {
  return crashKind(container) !== null;
}

/**
 * How the container crashed: its exit code when the status has one, and
 * whether that was a kill for memory. Null when it did not crash.
 */
function crashKind(container: CrashInput): { code: number | null; oom?: true; ghost?: true } | null {
  const { state } = container;
  if (state === 'running') return container.processExited ? { code: null, ghost: true } : null;
  if (state === 'dead') return { code: null };
  if (state !== 'exited' && state !== 'restarting') return null;
  const code = containerExitCode(container);
  if (code === 137 && container.oomKilled) return { code, oom: true };
  if (state === 'restarting') return { code };
  return code !== null && !STOP_EXIT_CODES.has(code) ? { code } : null;
}

/**
 * Kept in view while "Hide stopped" is on: running, paused, or crashed. A
 * crash is what the user most needs to see, so hiding it with the stopped
 * containers would defeat marking it.
 */
export function isShownWhenHidingStopped(container?: CrashInput): boolean {
  return !!container && (isAliveContainer(container) || isCrashedContainer(container));
}

// Health/state is carried by a feathered halo around the container icon (see
// .status-halo in main.css). Halo and tooltip resolve together so a newly
// handled state can't land in one and be forgotten in the other — they were
// once two parallel branch chains.
export function containerStatus(container: StatusInput, distinguishHealthy: boolean): ContainerStatus {
  const state = container.state;
  const ok = (halo: string, tooltip: string): ContainerStatus => ({ halo, tooltip, crashed: false });
  const crash = crashKind(container);
  if (crash) {
    const verb = state === 'restarting' ? '正在崩溃，重启中' : state === 'dead' ? '已失效' : '已崩溃';
    const detail = crash.ghost
      ? '，尽管 Docker 仍将其列为运行中'
      : crash.oom
        ? '（内存不足）'
        : crash.code === null
          ? ''
          : `（退出码 ${crash.code}）`;
    return { halo: 'status-halo-error', tooltip: `${verb}${detail}`, crashed: true };
  }
  if (state === 'running') {
    const portProblem = containerPortProblem(container);
    if (portProblem) return ok('status-halo-warning', `运行中，但 ${portProblem}`);
    if (!distinguishHealthy) return ok('status-halo-success', '运行中');
    return container.status?.toLowerCase().includes('(healthy)')
      ? ok('status-halo-success', '运行中（健康）')
      : ok('status-halo-info', '运行中（无健康检查）');
  }
  if (state === 'paused') return ok('status-halo-warning', '已暂停');
  if (state === 'exited') return ok('status-halo-error', '已退出');
  if (state === 'stopped') return ok('status-halo-error', '已停止');
  if (state === 'created') return ok('status-halo-muted', '已创建');
  return ok('status-halo-muted', state.charAt(0).toUpperCase() + state.slice(1));
}

/**
 * What the backends' container watch found wrong with a running container's
 * ports, in words, or null. Each kind shows only after two sweeps in a row.
 */
export function containerPortProblem(container: Pick<Container, 'state' | 'closedPorts' | 'unpublishedPorts'>): string | null {
  if (container.state !== 'running') return null;
  const parts: string[] = [];
  const list = (noun: string, ports: number[]) => `${noun} ${ports.join(', ')}`;
  if (container.closedPorts?.length) parts.push(`没有任何进程监听 ${list('端口', container.closedPorts)}`);
  if (container.unpublishedPorts?.length) parts.push(`${list('主机端口', container.unpublishedPorts)} 未发布`);
  return parts.length ? parts.join('; ') : null;
}

/** Controls which host replaces `[IP]` on non-Serve container WebUIs. */
export type NonTailscaleWebuiHost = 'auto' | 'tailscale' | 'lan';

export const NON_TAILSCALE_WEBUI_HOSTS: readonly NonTailscaleWebuiHost[] = ['auto', 'tailscale', 'lan'];

export function parseNonTailscaleWebuiHost(value: string | null | undefined): NonTailscaleWebuiHost {
  return value === 'tailscale' || value === 'lan' ? value : 'auto';
}

export interface WebuiUrlOptions {
  /** Prefer each container's Tailscale Serve/Funnel URL when available. */
  useTailscaleWebui?: boolean;
  /** Host used to replace `[IP]` on non-Serve containers. */
  nonTailscaleHost?: NonTailscaleWebuiHost;
  /** Server's Tailscale address (MagicDNS FQDN preferred, fallback IPv4). */
  tailscaleHost?: string | null;
  /** Server's detected LAN IPv4 address. */
  lanIp?: string | null;
}

type WebuiContainerInput = Pick<Container, 'webui' | 'ports'> &
  Partial<Pick<Container, 'name' | 'labels' | 'tailscale' | 'networkMode' | 'networkDriver' | 'networkSettings'>>;

function validateSafeHttpUrl(candidate: string): string | null {
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? candidate : null;
  } catch {
    return null;
  }
}

function formatUrlHost(host: string): string {
  const trimmed = host.trim();
  if (!trimmed) return trimmed;
  return trimmed.includes(':') && !trimmed.startsWith('[') ? `[${trimmed}]` : trimmed;
}

function fillWebuiPorts(template: string, ports?: Container['ports']): string {
  return template.replace(/\[PORT:(\d+)\]/g, (_match, privatePort) => {
    const portNum = parseInt(privatePort, 10);
    // Prefer a published TCP mapping, then any published mapping, so unpublished
    // entries sorted ahead by withStableOrder() never mask a published port.
    const mapped =
      ports?.find((p) => p.PrivatePort === portNum && Boolean(p.PublicPort) && p.Type === 'tcp') ??
      ports?.find((p) => p.PrivatePort === portNum && Boolean(p.PublicPort));
    return mapped?.PublicPort ? String(mapped.PublicPort) : privatePort;
  });
}

/**
 * Dedicated container IP on an L2 network (`macvlan` / `ipvlan`, such as
 * Unraid's `br0`). On those networks the container owns its own LAN IP rather
 * than sharing the Unraid host IP. User-created Docker `bridge` networks use
 * internal NAT IPs (`172.x.x.x`) and must NOT be treated as dedicated L2 IPs.
 */
function dedicatedL2ContainerIp(container: WebuiContainerInput): string | null {
  const driver = container.networkDriver;
  if (driver !== 'macvlan' && driver !== 'ipvlan') return null;
  const mode = container.networkMode;
  if (!mode) return null;
  const ip = container.networkSettings?.[mode]?.IPAddress?.trim();
  return ip || null;
}

/** Dot separated LDH labels: no userinfo, port, path or whitespace may reach the URL authority. */
const DNS_HOSTNAME = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

const UNREPLACED_TS_TOKEN = /\[(hostname|magicdns|noserve)\]/i;

/**
 * Resolve a container's Tailscale Serve/Funnel WebUI URL
 * (`https://<container>.<tailnet>.ts.net/...`), matching Unraid's
 * `DockerClient::getAllInfo()` rules for `[hostname][magicdns]` templates.
 *
 * Scoped strictly to Serve/Funnel containers: `[noserve]` containers,
 * incomplete placeholders, non-HTTP(S) schemes, and containers without an
 * active MagicDNS name (or with a name that is not a valid hostname) return null so they fall through to `resolveLocalWebuiUrl()`.
 */
export function resolveTailscaleWebuiUrl(container: WebuiContainerInput): string | null {
  const tsTpl = container.labels?.['net.unraid.docker.tailscale.webui']?.trim();
  if (!container.webui?.trim() || !tsTpl || !tsTpl.includes('[hostname][magicdns]')) return null;

  const ts = container.tailscale;
  if (!ts?.magicDnsEnabled) return null;

  const dns = ts.dnsName?.trim().replace(/\.+$/, '');
  if (!dns || !DNS_HOSTNAME.test(dns)) return null;

  const resolved = tsTpl
    .replace(/\[hostname\]\[magicdns\]/g, dns)
    .replace(/\[IP\]/g, dns)
    .replace(/\[PORT:(\d{1,5})\]/g, '443');

  if (UNREPLACED_TS_TOKEN.test(resolved)) return null;
  return validateSafeHttpUrl(resolved);
}

/**
 * Resolve the container's standard WebUI link, filling `[IP]` according to
 * `opts.nonTailscaleHost` (defaulting to `window.location.hostname`) and
 * `[PORT:n]` from published ports. Non-templated literal URLs (e.g.
 * `https://app.example.com`) pass through unchanged after scheme validation.
 */
export function resolveLocalWebuiUrl(container: WebuiContainerInput, opts: WebuiUrlOptions = {}): string | null {
  const tpl = container.webui?.trim();
  if (!tpl) return null;

  const dedicatedIp = dedicatedL2ContainerIp(container);
  let rawHost: string;
  if (dedicatedIp) {
    rawHost = dedicatedIp;
  } else if (opts.nonTailscaleHost === 'tailscale') {
    rawHost = opts.tailscaleHost?.trim() || window.location.hostname;
  } else if (opts.nonTailscaleHost === 'lan') {
    rawHost = opts.lanIp?.trim() || window.location.hostname;
  } else {
    rawHost = window.location.hostname;
  }

  const host = formatUrlHost(rawHost);
  const resolved = fillWebuiPorts(tpl.replace(/\[IP\]/g, host), container.ports);
  return validateSafeHttpUrl(resolved);
}

/**
 * The container's primary WebUI link: when `opts.useTailscaleWebui` is on and
 * the container exposes a Tailscale Serve/Funnel URL and its node is not
 * known to be offline, returns that URL;
 * otherwise resolves `container.webui` via `resolveLocalWebuiUrl()`.
 */
export function containerWebuiUrl(container: WebuiContainerInput, opts: WebuiUrlOptions = {}): string | null {
  // An offline Tailscale node cannot serve the page, so it never becomes the
  // primary link. `online: null` (unknown) still counts as usable.
  if (opts.useTailscaleWebui && container.tailscale?.online !== false) {
    const tsUrl = resolveTailscaleWebuiUrl(container);
    if (tsUrl) return tsUrl;
  }
  return resolveLocalWebuiUrl(container, opts);
}

/**
 * Tooltip for a disabled WebUI icon: distinguishes a configured container that
 * is simply stopped from one with no WebUI configured at all.
 */
export function containerWebuiDisabledTitle(
  container: WebuiContainerInput & Pick<Container, 'name'>,
  opts: WebuiUrlOptions = {},
): string {
  return containerWebuiUrl(container, opts)
    ? `${container.name} 未运行，因此其 WebUI 不可用。`
    : "未配置 WebUI。在容器的 Unraid 模板中设置 WebUI 字段以启用此项。";
}

/**
 * Running, and not a process that exited while Docker still lists it as
 * running. What the running counts count: a dead database must not make its
 * folder read as fully running next to its own crashed pill.
 */
export function isRunningContainer(container: Pick<Container, 'state' | 'processExited'>): boolean {
  return container.state === 'running' && !container.processExited;
}

/** Running or paused. "Hide stopped" keeps these, because both are alive. */
export function isAliveContainer(container?: Pick<Container, 'state'>): boolean {
  return container?.state === 'running' || container?.state === 'paused';
}

/** Unraid's edit form, or null when Unraid does not manage the container. */
export function containerEditUrl(container: Pick<Container, 'managed' | 'name'>): string | null {
  if (container.managed !== 'dockerman') return null;
  return `/Docker/UpdateContainer?xmlTemplate=edit:/boot/config/plugins/dockerMan/templates-user/my-${container.name}.xml`;
}

/**
 * Open Unraid's console or log terminal. `openTerminal` comes from dockerMan's
 * docker.js, which both the Docker page and the Dashboard load.
 */
export function openContainerTerminal(name: string, mode: 'console' | 'logs'): void {
  const more = mode === 'logs' ? '.log' : 'sh';
  const parentWindow = window.parent as typeof window & { openTerminal?: (tag: string, name: string, more: string) => void };
  if (parentWindow?.openTerminal) {
    parentWindow.openTerminal('docker', name, more);
  } else {
    // Fallback: open directly (dev mode or not in iframe)
    const suffix = mode === 'logs' ? `${encodeURIComponent(name)}.log` : encodeURIComponent(name);
    window.open(`/logterminal/${suffix}/`, '_blank');
  }
}

/**
 * Docker reports a container's state as a free-form English string
 * ("Up About an hour (healthy)", "Up 2 days", "Exited (137) 3 days ago",
 * "Restarting (1) 5 seconds ago", "Paused", "Created"…). The format varies
 * widely, so we translate it piece by piece rather than matching the whole
 * string: health suffixes, the "Up <duration>" running phrase, the "<n> <unit>
 * ago" tail on exited/restarting states, and the bare state words. Anything we
 * don't recognise is returned unchanged, so a future Docker wording can't end
 * up half-translated.
 */
export function translateDockerStatus(raw: string | undefined | null): string {
  if (!raw) return raw ?? '';
  let s = raw;

  // Health suffixes
  s = s
    .replace(/\(health: starting\)/gi, '（健康检测中）')
    .replace(/\(healthy\)/gi, '（健康）')
    .replace(/\(unhealthy\)/gi, '（不健康）');

  // "Up <duration>" running phrase (covers "About an hour/minute" too)
  s = s
    .replace(/^Up About an hour$/i, '已运行 约 1 小时')
    .replace(/^Up About a minute$/i, '已运行 约 1 分钟')
    .replace(/^Up (\d+)\s+second(?:s)?$/i, '已运行 $1 秒')
    .replace(/^Up (\d+)\s+minute(?:s)?$/i, '已运行 $1 分钟')
    .replace(/^Up (\d+)\s+hour(?:s)?$/i, '已运行 $1 小时')
    .replace(/^Up (\d+)\s+day(?:s)?$/i, '已运行 $1 天')
    .replace(/^Up (\d+)\s+week(?:s)?$/i, '已运行 $1 周')
    .replace(/^Up (\d+)\s+month(?:s)?$/i, '已运行 $1 个月')
    .replace(/^Up (\d+)\s+year(?:s)?$/i, '已运行 $1 年');

  // "<n> <unit> ago" tail on exited/restarting states
  s = s
    .replace(/(\d+)\s+second(?:s)? ago/gi, '$1 秒前')
    .replace(/(\d+)\s+minute(?:s)? ago/gi, '$1 分钟前')
    .replace(/(\d+)\s+hour(?:s)? ago/gi, '$1 小时前')
    .replace(/(\d+)\s+day(?:s)? ago/gi, '$1 天前')
    .replace(/(\d+)\s+week(?:s)? ago/gi, '$1 周前')
    .replace(/(\d+)\s+month(?:s)? ago/gi, '$1 个月前')
    .replace(/(\d+)\s+year(?:s)? ago/gi, '$1 年前');

  // Bare state words
  s = s
    .replace(/^Exited/g, '已退出')
    .replace(/^Restarting/g, '重启中')
    .replace(/^Paused/g, '已暂停')
    .replace(/^Created/g, '已创建')
    .replace(/^Dead/g, '已失效')
    .replace(/^Removing/g, '移除中');

  return s;
}

