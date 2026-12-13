import { getContentHash, parseCodeFrontmatter } from '@/utils';
import { pkgUp, winPath } from '@umijs/utils';
import assert from 'assert';
import type { ExampleBlockAsset } from 'dumi-assets-types';
import type { sync } from 'enhanced-resolve';
import fs from 'fs';
import path from 'path';
import {
  DEFAULT_DEMO_MODULE_EXTENSIONS,
  DEFAULT_DEMO_PLAIN_TEXT_EXTENSIONS,
} from '../constants';
import { IDumiTechStack } from '../types';

export interface IParsedBlockAsset {
  asset: ExampleBlockAsset;
  /**
   * resolveMap: {
   *   '@/constants': '/path/to/constants.ts',
   *   'antd/es/button': '/path/to/antd/es/button/index.jsx',
   * }
   */
  resolveMap: Record<string, string>;
  /** Resolved ordinary styles requested exclusively by side-effect imports. */
  sideEffectStyles?: string[];
  frontmatter: ReturnType<typeof parseCodeFrontmatter>['frontmatter'];
}

interface IParseBlockAssetOptions {
  fileAbsPath: string;
  fileLocale?: string;
  id: string;
  refAtomIds: string[];
  entryPointCode?: string;
  resolver: typeof sync;
  techStack: IDumiTechStack;
  cacheable?: boolean;
  routeMetaOnly?: boolean;
  collectSideEffectStyles?: boolean;
}

type BlockAssetCache = {
  deps: string[];
  depsKey: string;
  result: IParsedBlockAsset;
};

const MAX_BLOCK_ASSET_CACHE_SIZE = 512;
const blockAssetCache = new Map<string, BlockAssetCache>();
const MAX_SIDE_EFFECT_IMPORT_CACHE_ENTRIES = 512;
const MAX_SIDE_EFFECT_IMPORT_CACHE_CHARACTERS = 1024 * 1024;
const sideEffectImportCache = new Map<
  string,
  { imports: Record<string, boolean>; size: number }
>();
let sideEffectImportCacheCharacters = 0;

function cloneParsedBlockAsset(ret: IParsedBlockAsset): IParsedBlockAsset {
  return {
    asset: JSON.parse(JSON.stringify(ret.asset)),
    resolveMap: { ...ret.resolveMap },
    sideEffectStyles: ret.sideEffectStyles?.slice(),
    frontmatter: ret.frontmatter
      ? JSON.parse(JSON.stringify(ret.frontmatter))
      : ret.frontmatter,
  };
}

function getContentHashFromFile(file: string) {
  try {
    return getContentHash(fs.readFileSync(file, 'utf-8'));
  } catch {
    return 'missing';
  }
}

function getDepsKey(deps: string[]) {
  return JSON.stringify(
    Array.from(new Set(deps))
      .sort()
      .map((file) => `${winPath(file)}:${getContentHashFromFile(file)}`),
  );
}

function getParseCacheKey(opts: IParseBlockAssetOptions) {
  const entryContent =
    opts.entryPointCode ?? fs.readFileSync(opts.fileAbsPath, 'utf-8');

  return JSON.stringify({
    file: winPath(opts.fileAbsPath),
    fileLocale: opts.fileLocale,
    id: opts.id,
    refAtomIds: opts.refAtomIds,
    entryHash: getContentHash(entryContent),
    techStack: opts.techStack.name,
    runtimeOpts: opts.techStack.runtimeOpts,
    hasOnBlockLoad: Boolean(opts.techStack.onBlockLoad),
    hasGenerateMetadata: Boolean(opts.techStack.generateMetadata),
    hasGenerateSources: Boolean(opts.techStack.generateSources),
    collectSideEffectStyles: Boolean(opts.collectSideEffectStyles),
  });
}

function getParseDeps(ret: IParsedBlockAsset, entryFile: string) {
  return Object.values(ret.resolveMap).filter(
    (file) => path.isAbsolute(file) && file !== entryFile,
  );
}

function getCachedBlockAsset(cacheKey: string) {
  const cached = blockAssetCache.get(cacheKey);

  if (cached && cached.depsKey === getDepsKey(cached.deps)) {
    return cloneParsedBlockAsset(cached.result);
  }
}

function setCachedBlockAsset(
  cacheKey: string,
  ret: IParsedBlockAsset,
  deps: string[],
) {
  if (blockAssetCache.size >= MAX_BLOCK_ASSET_CACHE_SIZE) {
    const firstKey = blockAssetCache.keys().next().value;
    if (firstKey) blockAssetCache.delete(firstKey);
  }

  blockAssetCache.set(cacheKey, {
    deps,
    depsKey: getDepsKey(deps),
    result: cloneParsedBlockAsset(ret),
  });
}

function getSideEffectImports(code: string, ext: string) {
  // Keep the exact source and parser extension in the key: truncated content
  // hashes could reuse a different module's import usage. Only cache this pure
  // analysis; custom tech stack loaders must still run for every block.
  const cacheKey = process.env.DUMI_CACHE === 'none' ? '' : `${ext}\0${code}`;
  const cached = cacheKey ? sideEffectImportCache.get(cacheKey) : undefined;
  if (cached) return cached.imports;

  const imports: Record<string, boolean> = Object.create(null);
  const { parseSync }: typeof import('@swc/core') = require('@swc/core');

  try {
    const program = parseSync(
      code,
      ext === '.ts' || ext === '.tsx'
        ? { syntax: 'typescript', tsx: ext === '.tsx', decorators: true }
        : { syntax: 'ecmascript', jsx: ext === '.jsx', decorators: true },
    );

    for (const item of program.body) {
      if (item.type === 'ImportDeclaration') {
        if (
          item.typeOnly ||
          (item.specifiers.length > 0 &&
            item.specifiers.every(
              (specifier) =>
                specifier.type === 'ImportSpecifier' && specifier.isTypeOnly,
            ))
        ) {
          continue;
        }

        const source = item.source.value;
        imports[source] =
          imports[source] !== false && item.specifiers.length === 0;
      } else if (
        (item.type === 'ExportNamedDeclaration' ||
          item.type === 'ExportAllDeclaration') &&
        item.source &&
        !(item.type === 'ExportNamedDeclaration' && item.typeOnly)
      ) {
        imports[item.source.value] = false;
      }
    }
  } catch {
    // Unknown syntax must keep namespace imports rather than discard exports.
    return {};
  }

  if (cacheKey) {
    const size =
      cacheKey.length +
      Object.keys(imports).reduce((total, source) => total + source.length, 0);

    // Bound retained source and import strings as well as entry count, and never
    // retain the parsed AST. Oversized modules continue through the same parser.
    if (size <= MAX_SIDE_EFFECT_IMPORT_CACHE_CHARACTERS) {
      while (
        sideEffectImportCache.size >= MAX_SIDE_EFFECT_IMPORT_CACHE_ENTRIES ||
        sideEffectImportCacheCharacters + size >
          MAX_SIDE_EFFECT_IMPORT_CACHE_CHARACTERS
      ) {
        const first = sideEffectImportCache.entries().next().value!;
        sideEffectImportCache.delete(first[0]);
        sideEffectImportCacheCharacters -= first[1].size;
      }
      sideEffectImportCache.set(cacheKey, { imports, size });
      sideEffectImportCacheCharacters += size;
    }
  }

  return imports;
}

function localizeFrontmatter(
  frontmatter: Record<string, any>,
  locale?: string,
) {
  for (const key of ['description', 'title']) {
    frontmatter[key] = frontmatter[`${key}.${locale}`] || frontmatter[key];
  }
}

async function parseBlockAsset(opts: IParseBlockAssetOptions) {
  const cacheKey =
    opts.cacheable && !opts.routeMetaOnly ? getParseCacheKey(opts) : '';
  const cached = cacheKey ? getCachedBlockAsset(cacheKey) : undefined;

  if (cached) {
    return cached;
  }

  const asset: IParsedBlockAsset['asset'] = {
    type: 'BLOCK',
    id: opts.id,
    refAtomIds: opts.refAtomIds,
    dependencies: {},
    entry: '',
  };
  const result: IParsedBlockAsset = {
    asset,
    resolveMap: {},
    sideEffectStyles: [],
    frontmatter: null,
  };
  if (opts.routeMetaOnly) {
    const { frontmatter } = parseCodeFrontmatter(
      opts.entryPointCode ?? fs.readFileSync(opts.fileAbsPath, 'utf8'),
    );
    if (frontmatter) {
      localizeFrontmatter(frontmatter, opts.fileLocale);
      result.frontmatter = frontmatter;
    }
    if (opts.entryPointCode === undefined) {
      result.resolveMap[path.basename(opts.fileAbsPath)] = opts.fileAbsPath;
    }
    return result;
  }

  const styleImports = new Map<string, boolean>();
  // demo dependency analysis and asset processing
  const {
    build,
  }: typeof import('@umijs/bundler-utils/compiled/esbuild') = require('@umijs/bundler-utils/compiled/esbuild');
  const deferrer = build({
    // do not emit file
    write: false,
    // enable bundle for trigger onResolve hook, but all deps will be externalized
    bundle: true,
    logLevel: 'silent',
    format: 'esm',
    target: 'esnext',
    // esbuild need relative entry path
    entryPoints: [path.basename(opts.fileAbsPath)],
    absWorkingDir: path.dirname(opts.fileAbsPath),
    plugins: [
      {
        name: 'plugin-dumi-collect-deps',
        setup: (builder) => {
          builder.onResolve({ filter: /.*/ }, (args) => {
            const resolved =
              args.kind === 'entry-point'
                ? path.join(args.resolveDir, args.path)
                : opts.resolver(args.resolveDir, args.path);
            assert(
              resolved,
              `Can't resolve ${args.path} from ${args.resolveDir}`,
            );

            if (
              opts.collectSideEffectStyles &&
              opts.techStack.runtimeOpts &&
              args.kind !== 'entry-point' &&
              !/[?#]/.test(args.path) &&
              /\.(css|less|sass|scss|styl)$/i.test(resolved) &&
              !/\.module\.[^.]+$/i.test(resolved)
            ) {
              const key = args.path.startsWith('.')
                ? winPath(resolved)
                : args.path;
              styleImports.set(
                key,
                styleImports.get(key) !== false &&
                  args.kind === 'import-statement' &&
                  args.pluginData?.sideEffectImports?.[args.path] === true,
              );
            }

            if (args.kind !== 'entry-point' && !args.path.startsWith('.')) {
              const pkgJsonPath = pkgUp.pkgUpSync({
                cwd: resolved,
              });

              if (pkgJsonPath) {
                const pkg = require(pkgJsonPath);

                asset.dependencies[pkg.name] = {
                  type: 'NPM',
                  value: pkg.version,
                };
                if (opts.techStack.runtimeOpts)
                  result.resolveMap[args.path] = args.path;
              }

              // make all deps external
              return { path: args.path, external: true };
            }

            return {
              path: resolved,
              pluginData: {
                kind: args.kind,
                resolveDir: args.resolveDir,
                source: args.path,
              },
            };
          });

          builder.onLoad({ filter: /.*/ }, (args) => {
            let ext = path.extname(args.path);
            const techStack = opts.techStack;

            const isEntryPoint = args.pluginData.kind === 'entry-point';

            // always add extname for highlight in runtime
            const filename = `${
              isEntryPoint
                ? 'index'
                : winPath(
                    path.format({
                      ...path.parse(args.pluginData.source),
                      base: '',
                      ext: '',
                    }),
                  )
            }${ext}`;

            let entryPointCode = opts.entryPointCode;
            let contents: string | undefined = undefined;

            if (techStack.onBlockLoad) {
              const result = techStack.onBlockLoad({
                filename,
                entryPointCode: (entryPointCode ??= fs.readFileSync(
                  args.path,
                  'utf-8',
                )),
                ...args,
              });
              if (result) {
                ext = `.${result.type}`;
                contents = result.content;
              }
            }

            let isModule = DEFAULT_DEMO_MODULE_EXTENSIONS.includes(ext);
            let isPlainText = DEFAULT_DEMO_PLAIN_TEXT_EXTENSIONS.includes(ext);

            if (isModule || isPlainText) {
              asset.dependencies[filename] = {
                type: 'FILE',
                value:
                  opts.entryPointCode ?? fs.readFileSync(args.path, 'utf-8'),
              };

              const file = asset.dependencies[filename];

              // extract entry point frontmatter as asset metadata
              if (isEntryPoint) {
                const { code, frontmatter } = parseCodeFrontmatter(file.value);
                asset.entry = filename;

                if (frontmatter) {
                  // replace entry code when frontmatter available
                  file.value = code;
                  asset.dependencies[filename].value = code;

                  // TODO: locale for title & description
                  ['description', 'title', 'snapshot', 'keywords'].forEach(
                    (key) => {
                      asset[key as keyof IParsedBlockAsset['asset']] =
                        frontmatter?.[key];
                    },
                  );

                  // support locale prefix for title & description
                  localizeFrontmatter(frontmatter, opts.fileLocale);
                  result.frontmatter = frontmatter;
                }
              }

              // save file absolute path for load file via raw-loader
              // to avoid bundle same file to save bundle size
              if (
                opts.techStack.runtimeOpts &&
                (!isEntryPoint || !opts.entryPointCode)
              ) {
                result.resolveMap[filename] = args.path;
              }

              return {
                // only continue to load for module files
                contents: isModule ? contents ?? file.value : '',
                loader: isModule ? (ext.slice(1) as any) : 'text',
                pluginData: {
                  sideEffectImports:
                    opts.collectSideEffectStyles && isModule
                      ? getSideEffectImports(contents ?? file.value, ext)
                      : {},
                },
              };
            }
          });
        },
      },
    ],
  });

  let hasError = false;
  try {
    await deferrer;
  } catch {
    hasError = true;
    /**
     * eat errors, for preserve the dependency relationship of demo & md for md loader
     * to make sure the parent md can be re-compiling when demo errors be fixed
     * and don't worry, the real error still be reported by the demo loader
     */
  }

  if (!hasError) {
    result.sideEffectStyles = Array.from(styleImports)
      .filter(([, sideEffectOnly]) => sideEffectOnly)
      .map(([key]) => key);
  }

  if (!hasError && cacheKey) {
    setCachedBlockAsset(
      cacheKey,
      result,
      getParseDeps(result, opts.fileAbsPath),
    );
  }

  return result;
}

export default parseBlockAsset;
