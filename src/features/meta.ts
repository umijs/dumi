import type { IApi } from '@/types';
import {
  generateMetaChunkName,
  getContentHash,
  toImportSpecifier,
} from '@/utils';
import { winPath } from '@umijs/utils';
import path from 'path';
import type { IRoute } from 'umi';
import { shouldDeferImports } from './compile/utils';
import { isTabRouteFile } from './tabs/utils';

export const TABS_META_PATH = 'dumi/meta/tabs.ts';
export const ATOMS_META_PATH = 'dumi/meta/atoms.ts';
export const DEMO_INDEX_META_PATH = 'dumi/meta/demoIndex.ts';

type IMetaFiles = {
  index: number;
  file: string;
  id: string;
  isMarkdown?: boolean;
  loadDemoIndex?: boolean;
  loadDemoIndexMap?: boolean;
}[];

export default (api: IApi) => {
  const metaFiles: IMetaFiles = [];

  api.register({
    key: 'modifyRoutes',
    // make sure it is called last
    stage: Infinity,
    fn: (routes: Record<string, IRoute>) => {
      // reset for re-generate files
      metaFiles.length = 0;

      // collect all markdown route files for combine demos & page meta
      Object.values(routes).forEach((route) => {
        if (
          !route.isLayout &&
          !/\*|:/.test(route.path) &&
          route.file &&
          !isTabRouteFile(route.file)
        ) {
          metaFiles.push({
            index: metaFiles.length,
            file: winPath(route.file),
            id: route.id,
          });
        }
      });

      return routes;
    },
  });

  api.onGenerateFiles(async () => {
    // generate empty atoms, then fill it by ./parser.ts
    api.writeTmpFile({
      noPluginDir: true,
      path: ATOMS_META_PATH,
      content: 'export const components = null;',
    });

    const parsedMetaFiles: IMetaFiles = await api.applyPlugins({
      type: api.ApplyPluginsType.modify,
      key: 'dumi.modifyMetaFiles',
      initialValue: JSON.parse(JSON.stringify(metaFiles)),
    });

    // mark isMarkdown flag
    const useUtoopackDemoHMR =
      api.env === 'development' && Boolean(api.config.utoopack);

    const lazyImports = shouldDeferImports(api.env, api.config.utoopack);

    parsedMetaFiles.forEach((metaFile) => {
      metaFile.isMarkdown = metaFile.file.endsWith('.md');
      metaFile.loadDemoIndex = metaFile.isMarkdown && !useUtoopackDemoHMR;
      metaFile.loadDemoIndexMap = metaFile.isMarkdown && useUtoopackDemoHMR;
    });

    api.writeTmpFile({
      noPluginDir: true,
      path: 'dumi/meta/index.ts',
      tplPath: require.resolve('../templates/meta/index.ts.tpl'),
      context: {
        enableUtoopackHMR: useUtoopackDemoHMR,
        metaFiles: parsedMetaFiles,
        metaStructureHash: getContentHash(JSON.stringify(parsedMetaFiles)),
        chunkName: function chunkName(this) {
          if (lazyImports || !('file' in this)) {
            return '';
          }
          return `/* webpackChunkName: "${generateMetaChunkName(
            this.file,
            api.cwd,
            api.config.locales?.map(({ id }) => id),
          )}" */`;
        },
      },
    });

    api.writeTmpFile({
      noPluginDir: true,
      path: DEMO_INDEX_META_PATH,
      tplPath: require.resolve('../templates/meta/demoIndex.ts.tpl'),
      context: {
        metaFiles: parsedMetaFiles,
      },
    });

    // generate runtime plugin, to append page meta to route object
    api.writeTmpFile({
      noPluginDir: true,
      path: 'dumi/meta/runtime.ts',
      tplPath: require.resolve('../templates/meta/runtime.ts.tpl'),
      context: {
        deepmerge: toImportSpecifier(
          path.dirname(require.resolve('deepmerge/package')),
        ),
        rc_util: toImportSpecifier(
          path.dirname(require.resolve('rc-util/package')),
        ),
      },
    });

    // generate exports api
    api.writeTmpFile({
      noPluginDir: true,
      path: 'dumi/meta/exports.ts',
      tplPath: require.resolve('../templates/meta/exports.ts.tpl'),
      context: {},
    });
  });

  api.addRuntimePlugin(() => '@@/dumi/meta/runtime.ts');
};
