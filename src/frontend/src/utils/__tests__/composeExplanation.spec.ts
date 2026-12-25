import { describe, it, expect } from 'vitest';
import { explanationLines } from '../composeExplanation';

describe('explanationLines', () => {
  it('writes every known part as a plain line', () => {
    const lines = explanationLines({
      code: 'invalid_port',
      summary: 'A port in the compose file is not valid.',
      hint: 'Write the port out.',
      subject: '192.0.2.1:/x.sock',
      service: 'api',
      env_vars: ['PORT', 'HOME'],
    });

    expect(lines).toEqual([
      '',
      '说明： A port in the compose file is not valid.',
      '服务：api',
      '值：192.0.2.1:/x.sock',
      'Write the port out.',
      '此文件用到、且已在 compose 运行环境中设置好的变量: PORT, HOME',
    ]);
  });

  it('leaves out the parts that are not known', () => {
    const lines = explanationLines({ code: 'x', summary: 's', hint: 'h', subject: null, service: null, env_vars: [] });

    expect(lines).toEqual(['', '说明： s', 'h']);
  });
});
