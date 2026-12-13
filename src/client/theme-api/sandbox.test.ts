// @vitest-environment jsdom
import sdk from '@stackblitz/sdk';
import * as codeSandbox from 'codesandbox-import-utils/lib/api/define';
import type { IPreviewerProps } from 'dumi';
import { vi } from 'vitest';
import { openCodeSandbox } from './openCodeSandbox';
import { openStackBlitz } from './openStackBlitz';
import { setPluginManager } from './utils';

vi.mock('dumi', () => ({ ApplyPluginsType: { modify: 'modify' } }));

afterEach(() => vi.restoreAllMocks());

test.each([
  ['16.14.0', null, 'ReactDOM.render('],
  ['>=16.8', '17.0.2', 'ReactDOM.render('],
  [null, '^17.0.0', 'ReactDOM.render('],
  [null, '<18', 'ReactDOM.render('],
  ['18.3.1', null, 'createRoot('],
  [null, '19.2.9', 'createRoot('],
  ['19.0.0-rc.1', null, 'createRoot('],
  [null, '^19.0.0', 'createRoot('],
  ['~19.2.0', null, 'createRoot('],
  [null, '>=18', 'createRoot('],
  [null, null, 'createRoot('],
])('exports react %s and react-dom %s', (react, dom, renderer) => {
  const props: IPreviewerProps = {
    children: null,
    demoUrl: '/',
    asset: {
      id: 'demo',
      type: 'BLOCK',
      refAtomIds: [],
      dependencies: {
        'index.tsx': { type: 'FILE', value: 'export default () => null' },
      },
    },
  };
  const deps = props.asset.dependencies;
  if (react) deps.react = { type: 'NPM', value: react };
  if (dom) deps['react-dom'] = { type: 'NPM', value: dom };

  setPluginManager({ applyPlugins: ({ initialValue }) => initialValue });
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
  const serialize = vi.spyOn(codeSandbox, 'getParameters');
  const openProject = vi.spyOn(sdk, 'openProject').mockImplementation(() => {});

  openCodeSandbox(props);
  openStackBlitz(props);

  const sandbox = serialize.mock.calls[0][0].files;
  const stackblitz = openProject.mock.calls[0][0].files;
  for (const json of [
    sandbox['package.json'].content,
    stackblitz['package.json'],
  ]) {
    expect(JSON.parse(json).dependencies).toEqual({
      react: react ?? dom ?? 'latest',
      'react-dom': dom ?? react ?? 'latest',
    });
  }
  expect(sandbox['index.tsx'].content).toContain(renderer);
  expect(stackblitz['index.tsx']).toContain(renderer);
});
