/**
 * Plain-words explanations for known docker compose failures, ported from
 * `ComposeErrorExplainer.php`.
 *
 * The tables below must stay identical to the PHP class and to
 * `tests/fixtures/compose-errors/patterns.json`. `compose-errors.spec.ts` and
 * `ComposeErrorExplainerTest.php` both compare against that file and run its
 * cases. Change all three together.
 */

import { readFileSync, statSync } from 'node:fs';

export interface ComposeErrorExplanation {
    code: string;
    summary: string;
    hint: string;
    /** The value the failure is about (a port value, image, path), when it could be read. */
    subject: string | null;
    /** The compose service the failure names, when it could be read. */
    service: string | null;
    /** Names of the ${VAR}s in the compose file that the environment already sets. Never values. */
    env_vars: string[];
}

interface CodeInfo {
    summary: string;
    hint: string;
    env_vars: boolean;
}

/** Longest compose file read when listing its variables. */
const MAX_FILE_BYTES = 1_048_576;

export const COMPOSE_ERROR_CODES: Record<string, CodeInfo> = {
    invalid_port: {
        summary: "compose 文件中的某个端口无效。",
        hint: "某个 ports 条目解析出的不是端口号。如果它用了 ${VAR}，该变量的值可能出乎意料：compose 先读它运行的环境，再读堆栈的 env 文件。请在 compose 文件中直接写明端口，或给变量改名。",
        env_vars: true,
    },
    invalid_interpolation: {
        summary: "compose 文件中某个 ${VAR} 的写法 compose 读不了。",
        hint: "检查所指设置附近的 ${...} 语法。要写字面美元符号，请用 $$。",
        env_vars: true,
    },
    port_in_use: {
        summary: "此服务器上某个端口已被占用。",
        hint: "另一个容器或服务用了相同的主机端口。请在 ports 条目中换一个主机端口，或停掉另一个。",
        env_vars: false,
    },
    build_failed: {
        summary: "堆栈自行构建的某个镜像构建失败。",
        hint: "查看日志中的构建输出。错误通常在 Dockerfile 或它复制的文件里。",
        env_vars: false,
    },
    command_not_found: {
        summary: "某个容器无法启动，因为其命令在镜像内不存在。",
        hint: "检查 compose 文件中的 entrypoint 和 command 条目。该路径在镜像内部，不在此服务器上。",
        env_vars: false,
    },
    image_access_denied: {
        summary: "Docker 无法拉取某个镜像：访问被拒绝，或仓库不存在。",
        hint: "检查镜像名是否有拼写错误。私有镜像请先登录其仓库；自己构建的镜像请构建而非拉取。",
        env_vars: false,
    },
    image_not_found: {
        summary: "仓库中找不到该镜像标签。",
        hint: "检查 image 条目中的标签。标签可能拼错，或已被移除。",
        env_vars: false,
    },
    missing_file: {
        summary: "堆栈需要的某个文件或文件夹不存在。",
        hint: "检查 compose 文件中的 env_file 和绑定挂载路径，并确认每个路径在此服务器上都存在。",
        env_vars: false,
    },
    network_not_found: {
        summary: "堆栈使用的某个网络不存在。",
        hint: "文件将其标为 external。请先创建该网络，或去掉 external 设置让 compose 创建它。",
        env_vars: false,
    },
    yaml_syntax: {
        summary: "compose 文件不是有效的 YAML。",
        hint: "检查所指行附近的缩进和标点。YAML 不允许用制表符缩进。",
        env_vars: false,
    },
};

/**
 * First match wins. Named group `subject` is the value to show.
 *
 * The image patterns skip a text where a build follows: compose tries to pull
 * an image it is about to build, and that failed pull is harmless.
 */
export const COMPOSE_ERROR_PATTERNS: { code: string; regex: string }[] = [
    { code: "build_failed", regex: "failed to solve:" },
    { code: "command_not_found", regex: "OCI runtime create failed[^\\n]*exec: (?<subject>\"[^\"]*\"): (?:stat \\S+: no such file or directory|executable file not found)" },
    { code: "invalid_port", regex: "no port specified:\\s*(?<subject>[^\\s<]+)" },
    { code: "invalid_port", regex: "invalid (?:container|host)?port:?\\s*(?<subject>\"[^\"]*\"|\\S+)?" },
    { code: "yaml_syntax", regex: "yaml: (?<subject>line \\d+)" },
    { code: "invalid_interpolation", regex: "invalid interpolation format(?: for (?<subject>[^:\\s]+))?" },
    { code: "port_in_use", regex: "Bind for (?<subject>\\S+) failed: port is already allocated" },
    { code: "port_in_use", regex: "listen \\w+ (?<subject>\\S+): bind: address already in use" },
    { code: "port_in_use", regex: "port is already allocated|address already in use" },
    { code: "image_access_denied", regex: "pull access denied for (?<subject>[^,\\s]+)(?![\\s\\S]*\\bBuilding\\b)" },
    { code: "image_not_found", regex: "manifest for (?<subject>\\S+) not found(?![\\s\\S]*\\bBuilding\\b)" },
    { code: "image_not_found", regex: "manifest unknown(?![\\s\\S]*\\bBuilding\\b)" },
    { code: "network_not_found", regex: "network (?<subject>\\S+) declared as external, but could not be found" },
    { code: "network_not_found", regex: "network (?<subject>\\S+) not found" },
    { code: "missing_file", regex: "env file (?<subject>\\S+) not found" },
    { code: "missing_file", regex: "(?:stat|open|lstat) (?<subject>\\S+): no such file or directory" },
    { code: "missing_file", regex: "no such file or directory" },
];

export const COMPOSE_SERVICE_REGEXES: string[] = [
    "services\\.(?<service>[A-Za-z0-9_-]+)",
    "service [\"'](?<service>[A-Za-z0-9._-]+)[\"']",
];

/** Trim whitespace and quotes. An empty value becomes null. */
function clean(value: string | undefined): string | null {
    const trimmed = (value ?? '').replace(/^[\s'"]+|[\s'"]+$/g, '');
    return trimmed === '' ? null : trimmed;
}

function serviceIn(text: string): string | null {
    for (const regex of COMPOSE_SERVICE_REGEXES) {
        const match = new RegExp(regex, 'i').exec(text);
        if (match) return clean(match.groups?.service);
    }
    return null;
}

/** Names of the ${VAR}s in `content` that `isSet` reports as set. */
export function variablesSetIn(content: string, isSet: (name: string) => boolean = defaultIsSet): string[] {
    // "$$" is a literal dollar sign, not a variable.
    const names = new Set<string>();
    for (const match of content.matchAll(/(?<!\$)\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)) names.add(match[1]);
    return [...names].filter((name) => isSet(name)).sort();
}

function defaultIsSet(name: string): boolean {
    return process.env[name] !== undefined;
}

/** `variablesSetIn` for a compose file on disk. Unreadable or huge files give an empty list. */
export function variablesSetInFile(composeFile: string, isSet?: (name: string) => boolean): string[] {
    try {
        if (!statSync(composeFile).isFile()) return [];
        return variablesSetIn(readFileSync(composeFile, 'utf8').slice(0, MAX_FILE_BYTES), isSet);
    } catch {
        return [];
    }
}

/**
 * Explain a compose or Docker failure.
 *
 * @param text        The failure text, as compose printed it.
 * @param composeFile Path of the stack's compose file, to list its variables.
 * @returns null when nothing matches.
 */
export function explainComposeError(
    text: string,
    composeFile?: string | null,
    isSet?: (name: string) => boolean
): ComposeErrorExplanation | null {
    if (text.trim() === '') return null;

    for (const pattern of COMPOSE_ERROR_PATTERNS) {
        const match = new RegExp(pattern.regex, 'i').exec(text);
        if (!match) continue;

        const info = COMPOSE_ERROR_CODES[pattern.code];
        return {
            code: pattern.code,
            summary: info.summary,
            hint: info.hint,
            subject: clean(match.groups?.subject),
            service: serviceIn(text),
            env_vars: info.env_vars && composeFile ? variablesSetInFile(composeFile, isSet) : [],
        };
    }
    return null;
}
