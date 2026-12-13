import { isTabRouteFile } from '@/features/tabs/utils';
import type { IThemeLoadResult } from '@/features/theme/loader';
import {
  CONTENT_TEXTS_OBJ_NAME,
  UTOOPACK_LOADER_CTX_KEY,
} from '@/loaders/constants';
import { generateMetaChunkName, getCache, getContentHash } from '@/utils';
import { Mustache, lodash, winPath } from '@umijs/utils';
import fs from 'fs';
import path from 'path';
import {
  publishProductionEntry,
  shareProductionTransform,
} from './shareProductionTransform';
import transform, {
  type IMdTransformerOptions,
  type IMdTransformerResult,
} from './transformer';

interface IMdLoaderDefaultModeOptions
  extends Omit<IMdTransformerOptions, 'fileAbsPath'> {
  mode?: 'markdown';
  builtins: IThemeLoadResult['builtins'];
  onResolveDemos?: (
    demos: NonNullable<IMdTransformerResult['meta']['demos']>,
  ) => void;
  onResolveAtomMeta?: (
    atomId: string,
    meta: IMdTransformerResult['meta']['frontmatter'],
  ) => void;
  demoAssetsFile?: string;
  disableLiveDemo: boolean;
  lazyDynamicImports?: boolean;
}

interface IMdLoaderDemosModeOptions
  extends Omit<IMdLoaderDefaultModeOptions, 'builtins' | 'mode'> {
  mode: 'meta';
}

interface IMdLoaderDemoModeOptions
  extends Omit<IMdLoaderDefaultModeOptions, 'builtins' | 'mode'> {
  mode: 'demo';
}

interface IMdLoaderDemoIndexModeOptions
  extends Omit<IMdLoaderDefaultModeOptions, 'builtins' | 'mode'> {
  mode: 'demo-index';
}

interface IMdLoaderFrontmatterModeOptions
  extends Omit<IMdLoaderDefaultModeOptions, 'builtins' | 'mode'> {
  mode: 'frontmatter';
}

interface IMdLoaderTextModeOptions
  extends Omit<IMdLoaderDefaultModeOptions, 'builtins' | 'mode'> {
  mode: 'text';
}

interface IMdLoaderRenderTextModeOptions
  extends Omit<IMdLoaderDefaultModeOptions, 'builtins' | 'mode'> {
  mode: 'text-render';
}

export type IMdLoaderOptions =
  | IMdLoaderDefaultModeOptions
  | IMdLoaderDemosModeOptions
  | IMdLoaderDemoModeOptions
  | IMdLoaderFrontmatterModeOptions
  | IMdLoaderTextModeOptions
  | IMdLoaderRenderTextModeOptions
  | IMdLoaderDemoIndexModeOptions;

interface IDemoDependency {
  key: string;
  specifier: string;
  sideEffectOnly: boolean;
}

type MdLoaderCache = {
  getSync: (key: string, defaultValue: any) => any;
};

type MdLoaderCachedResult = IMdTransformerResult & {
  __dumiCacheSession?: string;
};

type MdLoaderCachedDeps = {
  cacheSession: string;
  deps: string[];
};

// Parsed demo metadata now includes source import usage.
const MD_LOADER_CACHE_VERSION = 1;

function isMalformedCacheError(err: unknown) {
  return (
    err instanceof SyntaxError ||
    (err instanceof Error &&
      /Unexpected end of JSON input|Unterminated string in JSON/.test(
        err.message,
      ))
  );
}

export function getMdLoaderCacheSync<T>(
  cache: MdLoaderCache,
  key: string,
  defaultValue: T,
): T {
  try {
    return cache.getSync(key, defaultValue);
  } catch (err) {
    if (isMalformedCacheError(err)) return defaultValue;

    throw err;
  }
}

function getDemoSidecarFiles(file: string) {
  const { dir, name } = path.parse(file);
  const mdFile = path.join(dir, `${name}.md`);

  return fs.existsSync(mdFile) ? [mdFile] : [];
}

export function getDemoSourceFiles(
  demos: IMdTransformerResult['meta']['demos'] = [],
) {
  const files = new Set<string>();

  demos.forEach((demo) => {
    if ('resolveMap' in demo) {
      Object.values(demo.resolveMap)
        .filter((p) => path.isAbsolute(p))
        .forEach((file) => {
          files.add(file);
          getDemoSidecarFiles(file).forEach((sidecarFile) =>
            files.add(sidecarFile),
          );
        });
    }
  });

  return Array.from(files);
}

function isRelativePath(path: string) {
  return /^\.{1,2}(?!\w)/.test(path);
}

function normalizeRouteFile(file: string) {
  return winPath(file).replace(/\.(mdx?)\.js$/, '.$1');
}

function getRouteId(opts: IMdLoaderOptions, fileAbsPath: string) {
  const normalizedFile = normalizeRouteFile(fileAbsPath);
  const route = Object.values(opts.routes ?? {}).find((item) => {
    const routeFile = (item as any).file || (item as any).__absFile;

    return routeFile && normalizeRouteFile(routeFile) === normalizedFile;
  });

  return (route as any)?.id as string | undefined;
}

export function emitDefault(
  this: any,
  opts: IMdLoaderDefaultModeOptions,
  ret: IMdTransformerResult,
) {
  const { frontmatter, demos } = ret.meta;
  const sharedDemoProps = ret.meta.demoSharedProps ?? [];
  const isTabContent = isTabRouteFile(this.resourcePath);
  // do not wrap DumiPage for tab content
  const wrapper = isTabContent ? '' : 'DumiPage';
  // Keep the render dependency separate from the lazy metadata dependency in
  // Utoopack development. The render dependency can then propagate updates to
  // this React Refresh boundary, while the metadata dependency self-accepts
  // without pulling the global metadata graph into each Markdown update.
  const textMode =
    UTOOPACK_LOADER_CTX_KEY in (opts as any) &&
    process.env.NODE_ENV !== 'production'
      ? 'text-render'
      : 'text';

  // apply demos resolve hook
  if (demos && opts.onResolveDemos) {
    opts.onResolveDemos(demos);
  }

  if (demos && opts.demoAssetsFile) {
    const assets = demos.reduce<string[]>((acc, demo) => {
      if ('asset' in demo) acc.push(JSON.stringify(demo.asset));
      return acc;
    }, []);

    if (assets.length) {
      fs.mkdirSync(path.dirname(opts.demoAssetsFile), { recursive: true });
      fs.appendFileSync(opts.demoAssetsFile, `${assets.join('\n')}\n`);
    }
  }

  // apply atom meta resolve hook
  if (frontmatter!.atomId && opts.onResolveAtomMeta) {
    opts.onResolveAtomMeta(frontmatter!.atomId, frontmatter);
  }
  // Use ret.meta.embeds directly instead of this.getDependencies().slice(1):
  // - In webpack, getDependencies() returns [resourcePath, ...addDependency() files]
  //   so slice(1) gets the embedded files.
  // - In utoopack (turbopack), getDependencies() may return [] or only explicitly
  //   added items without the resource, making slice(1) unreliable.
  // ret.meta.embeds is the canonical list of embedded markdown files from the
  // transformer, so use it directly.
  const embeddedMdFiles = (ret.meta.embeds ?? []).filter(
    (filePath: string) =>
      filePath.endsWith('.md') && !filePath.includes('node_modules'),
  );
  // import all builtin components, may be used by markdown content
  return `${Object.values(opts.builtins)
    .map((item) => `import ${item.specifier} from '${winPath(item.source)}';`)
    .join('\n')}
${embeddedMdFiles
  .map(
    (md: string) => `
import '${winPath(md)}?watch=parent';
`,
  )
  .join('\n')}
import LoadingComponent from '@@/dumi/theme/loading';
import React, { Suspense } from 'react';
import { DumiPage } from 'dumi';
import { texts as ${CONTENT_TEXTS_OBJ_NAME} } from '${winPath(
    this.resourcePath,
  )}?type=${textMode}';
${
  sharedDemoProps.length
    ? `const __dumi_demo_shared_props__ = ${JSON.stringify(sharedDemoProps)};`
    : ''
}

// export named function for fastRefresh
// ref: https://github.com/pmmmwh/react-refresh-webpack-plugin/blob/main/docs/TROUBLESHOOTING.md#edits-always-lead-to-full-reload
function DumiMarkdownContent() {
  return (
    <${wrapper}>
      <Suspense fallback={<LoadingComponent />}>
        ${ret.content}
      </Suspense>
    </${wrapper}>
  )
}

export default DumiMarkdownContent;`;
}

function emitDemo(
  this: any,
  opts: IMdLoaderDemoModeOptions,
  ret: IMdTransformerResult,
) {
  const { demos } = ret.meta;
  const shareDepsMap: Record<string, string> = {};
  const demoDepsMap: Record<string, Record<string, string>> = {};
  const relativeDepsMap: Record<string, Record<string, string>> = {};
  const sideEffectDepsMap = new Map<string, boolean>();

  demos?.forEach((demo) => {
    if ('resolveMap' in demo && 'asset' in demo) {
      const entryFileName = Object.keys(demo.asset.dependencies)[0];
      demoDepsMap[demo.id] ??= {};
      relativeDepsMap[demo.id] ??= {};
      Object.keys(demo.resolveMap).forEach((key, index) => {
        const specifier = `${demo.id.replace(/[^\w\d]/g, '_')}_deps_${index}`;
        if (key !== entryFileName) {
          const isRelative = isRelativePath(key);
          const normalizedKey = isRelative
            ? winPath(demo.resolveMap[key])
            : key;
          sideEffectDepsMap.set(
            normalizedKey,
            sideEffectDepsMap.get(normalizedKey) !== false &&
              demo.sideEffectStyles?.includes(normalizedKey) === true,
          );

          if (!shareDepsMap[normalizedKey]) {
            demoDepsMap[demo.id][normalizedKey] = specifier;
            shareDepsMap[normalizedKey] = specifier;
          } else {
            demoDepsMap[demo.id][normalizedKey] = shareDepsMap[normalizedKey];
          }

          if (isRelative) {
            relativeDepsMap[demo.id][key] = `{{{${
              shareDepsMap[normalizedKey] || specifier
            }}}}`;
          }
        }
      });
    }
  });

  const dedupedDemosDeps = opts.disableLiveDemo
    ? []
    : Object.entries(demoDepsMap).reduce<IDemoDependency[]>((acc, [, deps]) => {
        return acc.concat(
          Object.entries(deps)
            .map(([key, specifier]) => {
              const existingIndex = acc.findIndex((obj) => obj.key === key);
              if (existingIndex === -1) {
                return {
                  key,
                  specifier,
                  // Preserve webpack's namespace behavior, including custom style exports.
                  sideEffectOnly:
                    Boolean((opts as any)[UTOOPACK_LOADER_CTX_KEY]) &&
                    sideEffectDepsMap.get(key) === true,
                };
              }
              return undefined;
            })
            .filter((item): item is IDemoDependency => item !== undefined),
        );
      }, []);
  const routeId = getRouteId(opts, this.resourcePath);

  return Mustache.render(
    `import React from 'react';
import '${winPath(this.resourcePath)}?watch=parent';
{{#dedupedDemosDeps}}
{{#sideEffectOnly}}
import '{{{key}}}';
const {{{specifier}}} = {};
{{/sideEffectOnly}}
{{^sideEffectOnly}}
import * as {{{specifier}}} from '{{{key}}}';
{{/sideEffectOnly}}
{{/dedupedDemosDeps}}
export const demos = {
  {{#demos}}
  '{{{id}}}': {
    {{#component}}
    component: {{{component}}},
    {{/component}}
    asset: {{{renderAsset}}},
    {{#routeId}}
    routeId: '{{{routeId}}}',
    {{/routeId}}
    context: {{{renderContext}}},
    renderOpts: {{{renderRenderOpts}}},
  },
  {{/demos}}
};`,
    {
      demos,
      dedupedDemosDeps,
      routeId,
      renderAsset: function renderAsset(this: NonNullable<typeof demos>[0]) {
        // do not render asset for inline demo
        if (!('asset' in this)) return 'null';

        // render asset for normal demo
        let { asset } = this;
        const { resolveMap } = this;

        // use raw-loader to load all source files
        Object.keys(this.resolveMap).forEach((file: string) => {
          // skip un-existed source file, e.g. custom tech-stack return custom dependencies
          // skip non-file asset because resolveMap will contains all dependencies since 2.3.0
          if (asset.dependencies[file]?.type === 'FILE') {
            let assetValue = `{{{require('-!${resolveMap[file]}?dumi-raw').default}}}`;
            // mako and utoopack (turbopack) do not support webpack's -! inline loader syntax
            if (process.env.OKAM || (opts as any)[UTOOPACK_LOADER_CTX_KEY]) {
              assetValue = `{{{require('${resolveMap[file]}?dumi-raw').default}}}`;
            }
            // to avoid modify original asset object
            asset = lodash.cloneDeep(asset);
            asset.dependencies[file].value = assetValue;
          }
        });

        return JSON.stringify(asset, null, 2).replace(/"{{{|}}}"/g, '');
      },
      renderContext: function renderContext(
        this: NonNullable<typeof demos>[0],
      ) {
        // do not render context for inline demo && config babel-import-plugin project
        if (
          !('resolveMap' in this) ||
          !('asset' in this) ||
          opts.disableLiveDemo
        )
          return 'undefined';
        const context = Object.entries(demoDepsMap[this.id]).reduce(
          (acc, [key, specifier]) => ({
            ...acc,
            ...{ [key]: `{{{${specifier}}}}` },
          }),
          relativeDepsMap[this.id],
        );
        return JSON.stringify(context, null, 2).replace(/"{{{|}}}"/g, '');
      },
      renderRenderOpts: function renderRenderOpts(
        this: NonNullable<typeof demos>[0],
      ) {
        if (!('renderOpts' in this) || opts.disableLiveDemo) {
          return 'undefined';
        }
        const renderOpts = this.renderOpts;
        const propertyArray: string[] = [];

        if (renderOpts.compilePath) {
          propertyArray.push(`
          compile: async (...args) => {
            return (await import('${winPath(
              renderOpts.compilePath,
            )}')).default(...args);
          },`);
        }

        if (renderOpts.rendererPath) {
          propertyArray.push(`
            renderer: (await import('${winPath(
              renderOpts.rendererPath,
            )}')).default,`);
        }

        if (renderOpts.preflightPath) {
          propertyArray.push(`
            preflight: (await import('${winPath(
              renderOpts.preflightPath,
            )}')).default,`);
        }

        if (propertyArray.length === 0) return 'undefined';

        return `{
          ${propertyArray.join('\n')}
        }`;
      },
    },
  );
}

function renderDemoIndex(
  resourcePath: string,
  opts: Pick<
    IMdLoaderDemoIndexModeOptions,
    'cwd' | 'locales' | 'lazyDynamicImports'
  >,
  demos: IMdTransformerResult['meta']['demos'],
) {
  const comment = opts.lazyDynamicImports
    ? ''
    : `/* webpackChunkName: "${generateMetaChunkName(
        resourcePath,
        opts.cwd,
        opts.locales.map(({ id }) => id),
      )}" */`;
  return Mustache.render(
    `
export const demoIndex = {
  ids: {{{ids}}},
  getter: {{{getter}}}
};`,
    {
      ids: JSON.stringify(demos?.map((demo) => demo.id)),
      getter: `() => import(${comment}'${winPath(resourcePath)}?type=demo')`,
    },
  );
}

function emitDemoIndex(
  this: any,
  opts: IMdLoaderDemoIndexModeOptions,
  ret: IMdTransformerResult,
) {
  const { demos } = ret.meta;

  return `import '${winPath(this.resourcePath)}?watch=parent';
${renderDemoIndex(this.resourcePath, opts, demos)}`;
}

export function emitFrontmatter(
  this: any,
  opts: IMdLoaderFrontmatterModeOptions,
  ret: IMdTransformerResult,
) {
  const { demos } = ret.meta;
  const frontmatter = ret.meta.frontmatter!;
  const toc = ret.meta.toc ?? [];
  const resourcePath = winPath(this.resourcePath);
  const isUtoopack = UTOOPACK_LOADER_CTX_KEY in (opts as any);
  const enableUtoopackHMR = isUtoopack && process.env.NODE_ENV !== 'production';
  const routeMetaHMRPath = enableUtoopackHMR
    ? winPath(require.resolve('../../client/theme-api/routeMetaHMR'))
    : undefined;
  const routeId = getRouteId(opts, this.resourcePath);
  const demoIndex = renderDemoIndex(this.resourcePath, opts, demos);

  if (isUtoopack) {
    const routeStructureHash = getContentHash(
      JSON.stringify({
        atomId: frontmatter.atomId,
        demoIds: demos?.map(({ id }) => id),
        filename: frontmatter.filename,
        group: frontmatter.group,
        nav: frontmatter.nav,
        order: frontmatter.order,
        title: frontmatter.title,
      }),
    );
    const rendered = Mustache.render(
      `{{#enableUtoopackHMR}}
import { notifyRouteMetaHMR } from {{{routeMetaHMRSpecifier}}};
{{/enableUtoopackHMR}}
import '${resourcePath}?watch=parent';
globalThis.__DUMI_FM__ = globalThis.__DUMI_FM__ || {};
globalThis.__DUMI_TOC__ = globalThis.__DUMI_TOC__ || {};
{{#enableUtoopackHMR}}
const hadPreviousMeta = Object.prototype.hasOwnProperty.call(globalThis.__DUMI_FM__, '${resourcePath}');
globalThis.__DUMI_META_STRUCTURE_HASH__ = globalThis.__DUMI_META_STRUCTURE_HASH__ || {};
const previousRouteStructureHash = globalThis.__DUMI_META_STRUCTURE_HASH__['${resourcePath}'];
const didRouteStructureChange = previousRouteStructureHash !== undefined && previousRouteStructureHash !== '{{{routeStructureHash}}}';
globalThis.__DUMI_META_STRUCTURE_HASH__['${resourcePath}'] = '{{{routeStructureHash}}}';
const nextFrontmatter = {{{frontmatter}}};
const nextToc = {{{toc}}};
const frontmatter = globalThis.__DUMI_FM__['${resourcePath}'] || {};
const toc = globalThis.__DUMI_TOC__['${resourcePath}'] || [];
Object.keys(frontmatter).forEach((key) => delete frontmatter[key]);
Object.assign(frontmatter, nextFrontmatter);
toc.splice(0, toc.length, ...nextToc);
globalThis.__DUMI_FM__['${resourcePath}'] = frontmatter;
globalThis.__DUMI_TOC__['${resourcePath}'] = toc;
{{/enableUtoopackHMR}}
{{^enableUtoopackHMR}}
globalThis.__DUMI_FM__['${resourcePath}'] = {{{frontmatter}}};
globalThis.__DUMI_TOC__['${resourcePath}'] = {{{toc}}};
const frontmatter = globalThis.__DUMI_FM__['${resourcePath}'];
const toc = globalThis.__DUMI_TOC__['${resourcePath}'];
{{/enableUtoopackHMR}}
export { frontmatter, toc };
{{#enableUtoopackHMR}}
export const routeStructureHash = '{{{routeStructureHash}}}';
{{/enableUtoopackHMR}}
{{{demoIndex}}}
{{#enableUtoopackHMR}}
if (module.hot) {
  module.hot.accept();
  if (didRouteStructureChange) {
    module.hot.invalidate();
  }{{#routeId}} else if (hadPreviousMeta) {
    notifyRouteMetaHMR({{{routeId}}});
  }{{/routeId}}{{^routeId}} else if (hadPreviousMeta) {
    module.hot.invalidate();
  }{{/routeId}}
}
{{/enableUtoopackHMR}}`,
      {
        toc: JSON.stringify(toc),
        frontmatter: JSON.stringify(frontmatter),
        demoIndex,
        enableUtoopackHMR,
        routeId: routeId ? JSON.stringify(routeId) : undefined,
        routeMetaHMRSpecifier: routeMetaHMRPath
          ? JSON.stringify(routeMetaHMRPath)
          : undefined,
        routeStructureHash,
      },
    );
    return rendered;
  }

  return Mustache.render(
    `import '${resourcePath}?watch=parent';
export const toc = new Proxy({{{toc}}}, {});
export const frontmatter = new Proxy({{{frontmatter}}}, {});
{{{demoIndex}}}`,
    {
      toc: JSON.stringify(toc),
      frontmatter: JSON.stringify(frontmatter),
      demoIndex,
    },
  );
}

export function emitText(
  this: any,
  opts: IMdLoaderTextModeOptions,
  ret: IMdTransformerResult,
) {
  const texts = ret.meta.texts ?? [];
  const resourcePath = winPath(this.resourcePath);
  const enableUtoopackHMR =
    UTOOPACK_LOADER_CTX_KEY in (opts as any) &&
    process.env.NODE_ENV !== 'production';

  if (enableUtoopackHMR) {
    const routeId = getRouteId(opts, this.resourcePath);
    const routeMetaHMRSpecifier = JSON.stringify(
      winPath(require.resolve('../../client/theme-api/routeMetaHMR')),
    );

    return Mustache.render(
      `import { notifyRouteMetaHMR } from {{{routeMetaHMRSpecifier}}};
import {{{watchSpecifier}}};
globalThis.__DUMI_TEXTS__ = globalThis.__DUMI_TEXTS__ || {};
const hadPreviousTexts = Object.prototype.hasOwnProperty.call(globalThis.__DUMI_TEXTS__, {{{resourceSpecifier}}});
const nextTexts = {{{texts}}};
const texts = globalThis.__DUMI_TEXTS__[{{{resourceSpecifier}}}] || [];
texts.splice(0, texts.length, ...nextTexts);
globalThis.__DUMI_TEXTS__[{{{resourceSpecifier}}}] = texts;
export { texts };

if (module.hot) {
  module.hot.accept();
  {{#routeId}}if (hadPreviousTexts) {
    notifyRouteMetaHMR({{{routeId}}});
  }{{/routeId}}{{^routeId}}if (hadPreviousTexts) {
    module.hot.invalidate();
  }{{/routeId}}
}`,
      {
        resourceSpecifier: JSON.stringify(resourcePath),
        routeId: routeId ? JSON.stringify(routeId) : undefined,
        routeMetaHMRSpecifier,
        texts: JSON.stringify(texts),
        watchSpecifier: JSON.stringify(`${resourcePath}?watch=parent`),
      },
    );
  }

  return Mustache.render(
    `
  import '${resourcePath}?watch=parent';
  export const texts = {{{texts}}};
  `,
    {
      texts: JSON.stringify(texts),
    },
  );
}

export function emitRenderText(
  this: any,
  _opts: IMdLoaderRenderTextModeOptions,
  ret: IMdTransformerResult,
) {
  return Mustache.render(
    `
  import {{{watchSpecifier}}};
  export const texts = {{{texts}}};
  `,
    {
      texts: JSON.stringify(ret.meta.texts ?? []),
      watchSpecifier: JSON.stringify(
        `${winPath(this.resourcePath)}?watch=parent`,
      ),
    },
  );
}

function emit(this: any, opts: IMdLoaderOptions, ret: IMdTransformerResult) {
  const { demos, embeds } = ret.meta;

  // declare embedded files as loader dependency, for re-compiling when file changed
  embeds!.forEach((file) => this.addDependency(file));

  // demo-index only needs demo ids and lazy getters. Keep demo source files out
  // of the global meta dependency graph so JSX edits can stay local.
  if (opts.mode !== 'demo-index') {
    getDemoSourceFiles(demos).forEach((file) => this.addDependency(file));
  }

  // to avoid compile watch=parent virtual module
  if (this.resourceQuery.includes('watch=parent')) return null;

  switch (opts.mode) {
    case 'demo':
      return emitDemo.call(this, opts, ret);
    case 'demo-index':
      return emitDemoIndex.call(this, opts, ret);
    case 'frontmatter':
      return emitFrontmatter.call(this, opts, ret);
    case 'text':
      return emitText.call(this, opts, ret);
    case 'text-render':
      return emitRenderText.call(this, opts, ret);
    default:
      return emitDefault.call(this, opts as IMdLoaderDefaultModeOptions, ret);
  }
}

function getDepsCacheKey(
  deps: (typeof depsMapping)['0'] = [],
  cacheSession?: string,
  embedContents?: Map<string, string>,
) {
  if (!cacheSession) {
    return JSON.stringify(
      deps.map(
        (file) => `${file}:${getContentHash(fs.readFileSync(file, 'utf-8'))}`,
      ),
    );
  }

  // A sidecar may have been added since the dependency paths were cached.
  const files = Array.from(
    new Set(deps.concat(deps.flatMap(getDemoSidecarFiles))),
  );

  try {
    const keys = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8');
      if (embedContents?.has(file) && embedContents.get(file) !== content) {
        return undefined;
      }
      keys.push(`${file}:${getContentHash(content)}`);
    }
    return JSON.stringify(keys);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return undefined;
    }

    throw err;
  }
}

const deferrer: Record<string, Promise<IMdTransformerResult>> = {};
const depsMapping: Record<string, string[]> = {};
const loaderContextHashes = new WeakMap<NodeJS.Module, string>();

export default function mdLoader(this: any, content: string) {
  let opts: IMdLoaderOptions = this.getOptions();
  let cacheSession: string | undefined;
  let productionSession: string | undefined;
  const loaderContextPath: string | undefined = (opts as any)[
    UTOOPACK_LOADER_CTX_KEY
  ];
  const useUtoopackDemoHMR =
    process.env.NODE_ENV !== 'production' && Boolean(loaderContextPath);

  if (loaderContextPath) {
    const contextModuleId =
      process.env.DUMI_CACHE !== 'none'
        ? require.resolve(loaderContextPath)
        : undefined;
    const cachedContextModule = contextModuleId
      ? require.cache[contextModuleId]
      : undefined;
    // Fingerprint before a fresh require: a concurrent rewrite must never bind
    // newer file contents to an already evaluated, older context module.
    const initialContextHash =
      contextModuleId && !cachedContextModule
        ? getContentHash(fs.readFileSync(loaderContextPath, 'utf-8'), 32)
        : undefined;
    let ctx = require(loaderContextPath) as {
      techStacks: any[];
      builtins?: Record<string, { specifier: string; source: string }>;
      routes?: IMdLoaderOptions['routes'];
      alias?: IMdLoaderOptions['alias'];
      extraRemarkPlugins?: IMdLoaderOptions['extraRemarkPlugins'];
      extraRehypePlugins?: IMdLoaderOptions['extraRehypePlugins'];
      demoAssetsFile?: string;
      cacheSession?: string;
      productionCacheSession?: string;
    };
    if (
      contextModuleId &&
      (ctx.productionCacheSession || (useUtoopackDemoHMR && ctx.cacheSession))
    ) {
      // Workers can outlive a service. Check the generated context itself so a
      // cached Node module cannot hide its next service session. Hash content
      // rather than relying on timestamp precision or generated code syntax.
      const contextHash =
        initialContextHash ??
        getContentHash(fs.readFileSync(loaderContextPath, 'utf-8'), 32);
      if (
        cachedContextModule &&
        loaderContextHashes.get(cachedContextModule) !== contextHash
      ) {
        // Node also retains cached modules through each parent's children.
        // Detach only this context, leaving its imported modules untouched.
        const parents = new Set([
          cachedContextModule.parent,
          typeof module === 'undefined' ? undefined : module,
          ...Object.values(require.cache),
        ]);
        for (const parent of parents) {
          const children = parent?.children;
          const index = children?.indexOf(cachedContextModule) ?? -1;
          if (index !== -1) children!.splice(index, 1);
        }
        delete require.cache[contextModuleId];
        ctx = require(contextModuleId);
      }
      const contextModule = require.cache[contextModuleId];
      if (contextModule) loaderContextHashes.set(contextModule, contextHash);
    }
    productionSession =
      process.env.DUMI_CACHE !== 'none'
        ? ctx.productionCacheSession
        : undefined;
    cacheSession =
      productionSession ??
      (useUtoopackDemoHMR && process.env.DUMI_CACHE !== 'none'
        ? ctx.cacheSession
        : undefined);
    if (!opts.techStacks?.length) {
      (opts as any).techStacks = ctx.techStacks;
    }
    // autoAlias and framework plugins may update aliases after loader rules are built.
    if (ctx.alias !== undefined) {
      opts = { ...opts, alias: ctx.alias };
    }
    // builtins are not available at modifyConfig time in utoopack mode
    // (themeData is only set in modifyAppData, which is later).
    // Read them from the CJS loader-ctx file written in onGenerateFiles.
    if (ctx.builtins && !Object.keys((opts as any).builtins ?? {}).length) {
      (opts as any).builtins = ctx.builtins;
    }
    // routes are also generated later than modifyConfig in utoopack mode.
    if (ctx.routes && !Object.keys((opts as any).routes ?? {}).length) {
      (opts as any).routes = ctx.routes;
    }
    if (ctx.extraRemarkPlugins && !(opts as any).extraRemarkPlugins?.length) {
      (opts as any).extraRemarkPlugins = ctx.extraRemarkPlugins;
    }
    if (ctx.extraRehypePlugins && !(opts as any).extraRehypePlugins?.length) {
      (opts as any).extraRehypePlugins = ctx.extraRehypePlugins;
    }
    if (ctx.demoAssetsFile && !(opts as any).demoAssetsFile) {
      (opts as any).demoAssetsFile = ctx.demoAssetsFile;
    }
  }

  const cb = this.async();

  // disable cache for avoid assets metadata lost
  // because the onResolveDemos and onResolveAtomMeta hook does not be fired when cache hit
  if (
    (productionSession || process.env.NODE_ENV === 'production') &&
    ['onResolveDemos', 'onResolveAtomMeta', 'demoAssetsFile'].some(
      (k) => k in opts,
    )
  ) {
    this.cacheable(false);
  }

  const depsMappingKey = cacheSession
    ? `${cacheSession}:${this.resourcePath}`
    : this.resourcePath;

  // After this worker has rendered the page, HMR can share the full
  // transform across queries instead of running the preview hooks twice.
  // Custom block loaders and asset hooks can change demo metadata.
  // Keep the full transform when any of those hooks are present.
  if (
    useUtoopackDemoHMR &&
    opts.mode === 'frontmatter' &&
    opts.lazyDynamicImports &&
    !depsMapping[depsMappingKey] &&
    opts.techStacks?.every(
      (stack) =>
        !stack.onBlockLoad && !stack.generateMetadata && !stack.generateSources,
    )
  ) {
    // Partial results must never populate the full page or search caches.
    transform(content, {
      ...opts,
      fileAbsPath: winPath(this.resourcePath),
      useUtoopackDemoHMR,
      routeMetaOnly: true,
    })
      .then((ret) => emit.call(this, opts, ret))
      .then((output) => cb(null, output), cb);
    return;
  }

  const cache = getCache('md-loader');
  // Keep shared-worker keys compact: loader options include the entire route
  // table, and pending transforms retain several keys derived from this one.
  // Hash every option on each load so in-place route changes still invalidate.
  // Preserve the existing key format outside the shared-worker cache.
  const transformOptions = lodash.omit(opts, [
    'mode',
    'builtins',
    'onResolveDemos',
  ]) as Omit<IMdLoaderOptions, 'mode' | 'builtins' | 'onResolveDemos'>;
  let optionsCacheKey = JSON.stringify(transformOptions);
  if (cacheSession) optionsCacheKey = getContentHash(optionsCacheKey, 32);
  const baseCacheKey = [
    MD_LOADER_CACHE_VERSION,
    this.resourcePath,
    getContentHash(content),
    useUtoopackDemoHMR,
    optionsCacheKey,
  ].join(':');
  // Share dependency paths between workers of one service. A new service must
  // re-run custom plugins and tech stacks, whose functions cannot be hashed here.
  const depsCacheKey = cacheSession ? `deps:${baseCacheKey}` : undefined;
  const lookup = () => {
    const cachedDeps = depsCacheKey
      ? getMdLoaderCacheSync<MdLoaderCachedDeps | undefined>(
          cache,
          depsCacheKey,
          undefined,
        )
      : undefined;
    const deps =
      cachedDeps &&
      cachedDeps.cacheSession === cacheSession &&
      Array.isArray(cachedDeps.deps) &&
      cachedDeps.deps.every((file) => typeof file === 'string')
        ? cachedDeps.deps
        : depsMapping[depsMappingKey];
    const depsKey = getDepsCacheKey(deps, cacheSession);
    // format: {baseCacheKey:{deps:contenthash}[]}
    const cacheKey = [baseCacheKey, depsKey].join(':');
    const cacheRet =
      depsKey === undefined
        ? ''
        : getMdLoaderCacheSync<MdLoaderCachedResult | ''>(cache, cacheKey, '');
    // An older service can finish after this one and overwrite the shared result
    // file. Validate its owner before trusting the current service's path index.
    const matchesSession =
      !cacheSession ||
      !deps?.length ||
      (cacheRet && cacheRet.__dumiCacheSession === cacheSession);
    return {
      cacheKey,
      result: cacheRet && matchesSession ? cacheRet : undefined,
    };
  };
  const first = lookup();
  if (first.result) {
    cb(null, emit.call(this, opts, first.result));
    return;
  }
  const deferrerKey = cacheSession
    ? `${cacheSession}:${first.cacheKey}`
    : first.cacheKey;
  const compute = async () => {
    const embedContents = productionSession
      ? new Map<string, string>()
      : undefined;
    const ret = await transform(
      content,
      {
        ...transformOptions,
        fileAbsPath: winPath(this.resourcePath),
        useUtoopackDemoHMR,
        collectSideEffectStyles: Boolean(loaderContextPath),
      },
      embedContents,
    );
    // A plugin can change an embed after parsing or register its own dependency.
    // Share only when the bytes used by the transform match the cache key.
    const embeds = ret.meta.embeds!;
    if (embedContents && embeds.some((file) => !embedContents.has(file))) {
      return ret;
    }
    const deps = embeds.concat(getDemoSourceFiles(ret.meta.demos));
    depsMapping[depsMappingKey] = deps;
    const finalDepsKey = getDepsCacheKey(deps, cacheSession, embedContents);
    if (finalDepsKey !== undefined) {
      const publish = productionSession
        ? (key: string, value: unknown) =>
            publishProductionEntry(cache, key, value)
        : (key: string, value: unknown) => cache.setSync(key, value);
      publish(
        [baseCacheKey, finalDepsKey].join(':'),
        cacheSession && deps.length
          ? { ...ret, __dumiCacheSession: cacheSession }
          : ret,
      );
      if (depsCacheKey) publish(depsCacheKey, { cacheSession, deps });
    }
    return ret;
  };
  if (!(deferrerKey in deferrer)) {
    const task = productionSession
      ? shareProductionTransform(
          `${cache.path(
            `inflight:${productionSession}:${baseCacheKey}`,
          )}.pending`,
          () => lookup().result,
          compute,
        )
      : compute();
    deferrer[deferrerKey] = task.finally(() => {
      delete deferrer[deferrerKey];
    });
  }
  deferrer[deferrerKey]
    .then((ret) => emit.call(this, opts, ret))
    .then((output) => cb(null, output), cb);
}
