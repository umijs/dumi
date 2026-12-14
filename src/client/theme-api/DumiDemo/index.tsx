import { SP_ROUTE_PREFIX } from '@/constants';
import { useAppData, useDemo, useLocale, useSiteData } from 'dumi';
import React, { ComponentType, createElement, type FC } from 'react';
import type { IDemoData, IPreviewerProps } from '../types';

import Previewer from 'dumi/theme/builtins/Previewer';
import { useRenderer } from '../useRenderer';
import DemoErrorBoundary from './DemoErrorBoundary';
import { areDumiDemoPropsEqual } from './areDumiDemoPropsEqual';

type DemoGetter = () => Promise<{ demos: Record<string, IDemoData> }>;
type UseDemo = (
  id: string,
  loader?: DemoGetter,
  version?: string,
  routeId?: string,
) => IDemoData | undefined;

export interface IDumiDemoProps {
  demo: {
    id: string;
    inline?: boolean;
    loader?: DemoGetter;
    version?: string;
  };
  previewerProps: Omit<IPreviewerProps, 'asset' | 'children'>;
}

const InternalDumiDemo = (props: IDumiDemoProps) => {
  const { historyType } = useSiteData();
  const { basename } = useAppData();
  const { id: locale } = useLocale();
  const { id, loader, version } = props.demo;
  const demo = (useDemo as UseDemo)(id, loader, version)!;
  const { component, asset, renderOpts } = demo;

  const { canvasRef } = useRenderer({
    id,
    renderOpts: demo.renderOpts,
    component: demo.component,
  });

  // hide debug demo in production
  if (process.env.NODE_ENV === 'production' && props.previewerProps.debug)
    return null;

  const demoNode = (
    <DemoErrorBoundary>
      {renderOpts?.renderer ? (
        <div ref={canvasRef}></div>
      ) : (
        createElement(component as ComponentType)
      )}
    </DemoErrorBoundary>
  );

  if (props.demo.inline) {
    return demoNode;
  }

  const isHashRoute = historyType === 'hash';
  const routeQuery = new URLSearchParams({ locale });
  if (demo.routeId) routeQuery.set('routeId', demo.routeId);

  return (
    <Previewer
      asset={asset}
      demoUrl={
        // allow user override demoUrl by frontmatter
        props.previewerProps.demoUrl ||
        // when use hash route, browser can automatically handle relative paths starting with #
        `${isHashRoute ? `#` : ''}${basename}${SP_ROUTE_PREFIX}demos/${
          props.demo.id
        }?${routeQuery}`
      }
      {...props.previewerProps}
    >
      {props.previewerProps.iframe ? null : demoNode}
    </Previewer>
  );
};

export const DumiDemo: FC<IDumiDemoProps> = React.memo(
  InternalDumiDemo,
  areDumiDemoPropsEqual,
);

if (process.env.NODE_ENV !== 'production') {
  InternalDumiDemo.displayName = 'DumiDemo';
}
