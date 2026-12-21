import type { FloatingPanel } from './useFloatingPanel.js';

/**
 * A floating panel's resize grips: the right edge (width), the bottom edge
 * (height) and the bottom-right corner (both, with a visible pixel grip).
 * Double-clicking the corner puts the panel back where it started. With
 * `widthOnly` (a panel sized by its contents for now) only the right edge.
 */
export function PanelResizeHandles({
  panel,
  label,
  widthOnly = false,
}: {
  panel: FloatingPanel;
  label: string;
  widthOnly?: boolean;
}) {
  const widthHandle = (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Drag to change the ${label}'s width`}
      onPointerDown={(e) => panel.startResize(e, { w: true, h: false })}
      className="absolute top-0 -right-6 w-10 h-full z-10 cursor-ew-resize touch-none"
    />
  );
  if (widthOnly) return widthHandle;
  return (
    <>
      {widthHandle}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={`Drag to change the ${label}'s height`}
        onPointerDown={(e) => panel.startResize(e, { w: false, h: true })}
        className="absolute left-0 -bottom-6 w-full h-10 z-10 cursor-ns-resize touch-none"
      />
      <div
        role="separator"
        aria-label={`Drag to resize the ${label}; double-click to reset its size and spot`}
        title="Drag to resize · double-click to reset"
        onPointerDown={(e) => panel.startResize(e, { w: true, h: true })}
        onDoubleClick={panel.reset}
        className="absolute -right-6 -bottom-6 w-16 h-16 z-20 cursor-nwse-resize touch-none flex items-end justify-end p-4"
      >
        <span className="block w-6 h-6 border-r-2 border-b-2 border-text-muted" aria-hidden="true" />
      </div>
    </>
  );
}
