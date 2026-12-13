export function genReactRenderCode(version: string): string {
  const annotation = `/**
 * This is an auto-generated demo by dumi
 * if you think it is not working as expected,
 * please report the issue at
 * https://github.com/umijs/dumi/issues
 */`;

  if (version === 'latest' || Number.parseInt(version, 10) >= 18) {
    return `${annotation}

import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

const container = document.getElementById('root');

if (container) {
  createRoot(container).render(<App />);
}`;
  }

  return `${annotation}

import React from 'react';
import ReactDOM from 'react-dom';
import App from './App';

ReactDOM.render(
  <App />,
  document.getElementById('root'),
);`;
}
