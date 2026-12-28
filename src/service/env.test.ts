import { describe, expect, it } from 'vitest';
import { syncDumiDevServerCompressEnv } from './env';

describe('syncDumiDevServerCompressEnv', () => {
  it('maps DUMI_DEV_SERVER_COMPRESS to UMI_DEV_SERVER_COMPRESS when unset', () => {
    const env: NodeJS.ProcessEnv = {
      DUMI_DEV_SERVER_COMPRESS: 'none',
    };
    syncDumiDevServerCompressEnv(env);
    expect(env.UMI_DEV_SERVER_COMPRESS).toBe('none');
  });

  it('does not overwrite an explicit UMI_DEV_SERVER_COMPRESS value', () => {
    const env: NodeJS.ProcessEnv = {
      DUMI_DEV_SERVER_COMPRESS: 'none',
      UMI_DEV_SERVER_COMPRESS: 'gzip',
    };
    syncDumiDevServerCompressEnv(env);
    expect(env.UMI_DEV_SERVER_COMPRESS).toBe('gzip');
  });

  it('does nothing when DUMI_DEV_SERVER_COMPRESS is unset or empty', () => {
    const unsetEnv: NodeJS.ProcessEnv = {};
    syncDumiDevServerCompressEnv(unsetEnv);
    expect(unsetEnv.UMI_DEV_SERVER_COMPRESS).toBeUndefined();

    const emptyEnv: NodeJS.ProcessEnv = { DUMI_DEV_SERVER_COMPRESS: '' };
    syncDumiDevServerCompressEnv(emptyEnv);
    expect(emptyEnv.UMI_DEV_SERVER_COMPRESS).toBeUndefined();
  });
});
