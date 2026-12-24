import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

export interface CollapsibleRegionProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** Whether the region is expanded. */
  expanded: boolean;
  children?: ReactNode;
  /** Optional class for the inner overflow-clipping wrapper. */
  contentClassName?: string;
  /** Optional style override for the inner wrapper (e.g. padding). */
  contentStyle?: CSSProperties;
  /** Transition duration in milliseconds. Defaults to 220ms. */
  durationMs?: number;
}

/**
 * Smoothly animates height between collapsed (0fr) and expanded (1fr) using
 * the CSS Grid row interpolation trick with a 220ms precision easing curve.
 */
export function CollapsibleRegion({
  expanded,
  children,
  className,
  style,
  contentClassName,
  contentStyle,
  durationMs = 220,
  ...rest
}: CollapsibleRegionProps) {
  const rootStyle: CSSProperties = {
    display: 'grid',
    gridTemplateRows: expanded ? '1fr' : '0fr',
    transition: `grid-template-rows ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`,
    ...style,
  };

  const innerStyle: CSSProperties = {
    overflow: 'hidden',
    minHeight: 0,
    ...contentStyle,
  };

  const content = (
    <div
      className={contentClassName}
      style={innerStyle}
      aria-hidden={!expanded}
      data-collapsible-content=""
    >
      {children}
    </div>
  );

  return (
    <div
      {...rest}
      className={className}
      style={rootStyle}
      data-expanded={expanded ? 'true' : 'false'}
      aria-hidden={!expanded}
    >
      {content}
    </div>
  );
}

export default CollapsibleRegion;
