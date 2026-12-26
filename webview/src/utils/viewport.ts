/**
 * Get the #app element's bounding rect as the reference viewport.
 *
 * Font scaling is driven by the root `html` font-size (`--font-scale`) and
 * `#app` never receives CSS zoom, so viewport coordinates and layout-space
 * scroll coordinates share the same unit system.
 */
export function getAppViewport(): {
  width: number;
  height: number;
  top: number;
  left: number;
} {
  const appEl = document.getElementById('app');
  const appRect = appEl?.getBoundingClientRect();
  return {
    width: appRect?.width ?? window.innerWidth,
    height: appRect?.height ?? window.innerHeight,
    top: appRect?.top ?? 0,
    left: appRect?.left ?? 0,
  };
}

/**
 * Top offset of `node` relative to the top edge of `container`'s viewport.
 */
export function getLogicalOffsetTop(node: HTMLElement, container: HTMLElement): number {
  return node.getBoundingClientRect().top - container.getBoundingClientRect().top;
}
