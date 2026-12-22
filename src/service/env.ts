/**
 * Forward `DUMI_DEV_SERVER_COMPRESS` to `UMI_DEV_SERVER_COMPRESS` because
 * `@umijs/bundler-webpack` reads `process.env.UMI_DEV_SERVER_COMPRESS`
 * directly instead of using the framework prefix.
 */
export function syncDumiDevServerCompressEnv(
  env: NodeJS.ProcessEnv = process.env,
) {
  if (
    env.DUMI_DEV_SERVER_COMPRESS &&
    env.UMI_DEV_SERVER_COMPRESS === undefined
  ) {
    env.UMI_DEV_SERVER_COMPRESS = env.DUMI_DEV_SERVER_COMPRESS;
  }
}
