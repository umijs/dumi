import { genReactRenderCode } from './genReactRenderCode';

test.each(['18.3.1', '19.0.0', '19.0.0-rc.1', 'latest'])(
  'uses createRoot for React DOM %s',
  (version) => {
    const code = genReactRenderCode(version);

    expect(code).toContain("from 'react-dom/client'");
    expect(code).toContain('createRoot(container).render(<App />)');
    expect(code).not.toContain('ReactDOM.render');
  },
);

test.each(['16.14.0', '17.0.2'])(
  'uses the legacy renderer for React DOM %s',
  (version) => {
    const code = genReactRenderCode(version);

    expect(code).toContain('ReactDOM.render');
    expect(code).not.toContain('react-dom/client');
  },
);
