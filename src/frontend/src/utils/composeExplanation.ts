import type { ComposeErrorExplanation } from '@/types/compose';

export const ENV_VARS_LABEL = '此文件用到、且已在 compose 运行环境中设置好的变量';

/** The explanation as plain log lines, for the modal that shows only a status and a log. */
export function explanationLines(e: ComposeErrorExplanation): string[] {
  const lines = ['', `说明：${e.summary}`];
  if (e.service) lines.push(`服务：${e.service}`);
  if (e.subject) lines.push(`值：${e.subject}`);
  lines.push(e.hint);
  if (e.env_vars.length) {
    lines.push(`${ENV_VARS_LABEL}: ${e.env_vars.join(', ')}`);
  }
  return lines;
}
