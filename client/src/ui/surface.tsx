import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { VerizonMark } from "./verizon-mark";

type AppShellProps = {
  children: ReactNode;
};

type PanelProps = {
  children: ReactNode;
  labelledBy: string;
  compact?: boolean;
};

type ToolbarProps = {
  title: string;
  titleId?: string;
  children?: ReactNode;
};

type PanelFrame = {
  x: number;
  y: number;
  width: number;
  height: number;
};

const MIN_WIDTH = 320;
const MIN_HEIGHT = 360;
const DEFAULT_INSET = 24;

function clampFrame(frame: PanelFrame, bounds: DOMRect): PanelFrame {
  const width = Math.max(MIN_WIDTH, Math.min(frame.width, bounds.width));
  const height = Math.max(MIN_HEIGHT, Math.min(frame.height, bounds.height));
  const maxX = Math.max(0, bounds.width - width);
  const maxY = Math.max(0, bounds.height - height);

  return {
    width,
    height,
    x: Math.min(Math.max(0, frame.x), maxX),
    y: Math.min(Math.max(0, frame.y), maxY),
  };
}

function centerFrame(
  width: number,
  height: number,
  bounds: DOMRect,
): PanelFrame {
  return clampFrame(
    {
      x: (bounds.width - width) / 2,
      y: (bounds.height - height) / 2,
      width,
      height,
    },
    bounds,
  );
}

function defaultFrame(bounds: DOMRect): PanelFrame {
  return centerFrame(
    Math.max(MIN_WIDTH, bounds.width - DEFAULT_INSET * 2),
    Math.max(MIN_HEIGHT, bounds.height - DEFAULT_INSET * 2),
    bounds,
  );
}

export function AppShell({ children }: AppShellProps) {
  return <main className="page-shell">{children}</main>;
}

export function Panel({ children, labelledBy, compact = false }: PanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const dragState = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const resizeState = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originWidth: number;
    originHeight: number;
  } | null>(null);
  const [frame, setFrame] = useState<PanelFrame | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const interactive = !compact;

  const getBounds = useCallback(() => {
    return panelRef.current?.parentElement?.getBoundingClientRect() ?? null;
  }, []);

  useEffect(() => {
    if (!interactive) return;
    const bounds = getBounds();
    if (!bounds) return;
    setFrame(defaultFrame(bounds));
  }, [getBounds, interactive]);

  useEffect(() => {
    if (!interactive || !frame) return;

    const handleResize = () => {
      const bounds = getBounds();
      if (!bounds) return;
      setFrame((current) => (current ? clampFrame(current, bounds) : current));
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [frame, getBounds, interactive]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!interactive || !frame) return;

      const target = event.target as HTMLElement;
      if (target.closest(".panel-resize-handle")) return;

      const header = target.closest(".panel-header");
      if (!header || !panelRef.current?.contains(header)) return;
      if (target.closest("button, a, input")) return;

      dragState.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: frame.x,
        originY: frame.y,
      };
      setIsDragging(true);
      panelRef.current.setPointerCapture(event.pointerId);
    },
    [frame, interactive],
  );

  const handleResizeStart = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (!interactive || !frame) return;
      event.preventDefault();
      event.stopPropagation();

      resizeState.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originWidth: frame.width,
        originHeight: frame.height,
      };
      setIsResizing(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [frame, interactive],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const bounds = getBounds();
      if (!bounds) return;

      if (dragState.current?.pointerId === event.pointerId) {
        const deltaX = event.clientX - dragState.current.startX;
        const deltaY = event.clientY - dragState.current.startY;
        setFrame((current) =>
          current
            ? clampFrame(
                {
                  ...current,
                  x: dragState.current!.originX + deltaX,
                  y: dragState.current!.originY + deltaY,
                },
                bounds,
              )
            : current,
        );
      }

      if (resizeState.current?.pointerId === event.pointerId) {
        const deltaX = event.clientX - resizeState.current.startX;
        const deltaY = event.clientY - resizeState.current.startY;
        setFrame((current) =>
          current
            ? clampFrame(
                {
                  ...current,
                  width: resizeState.current!.originWidth + deltaX,
                  height: resizeState.current!.originHeight + deltaY,
                },
                bounds,
              )
            : current,
        );
      }
    },
    [getBounds],
  );

  const handlePointerUp = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (dragState.current?.pointerId === event.pointerId) {
      dragState.current = null;
      setIsDragging(false);
    }
    if (resizeState.current?.pointerId === event.pointerId) {
      resizeState.current = null;
      setIsResizing(false);
    }
  }, []);

  const className = compact
    ? "content-panel login-panel"
    : [
        "content-panel",
        "content-panel-interactive",
        isDragging ? "content-panel-dragging" : "",
        isResizing ? "content-panel-resizing" : "",
      ]
        .filter(Boolean)
        .join(" ");

  const style: CSSProperties | undefined = interactive
    ? frame
      ? {
          width: frame.width,
          height: frame.height,
          transform: `translate(${frame.x}px, ${frame.y}px)`,
        }
      : { visibility: "hidden" }
    : undefined;

  return (
    <section
      ref={panelRef}
      className={className}
      aria-labelledby={labelledBy}
      style={style}
      onPointerDown={interactive ? handlePointerDown : undefined}
      onPointerMove={interactive ? handlePointerMove : undefined}
      onPointerUp={interactive ? handlePointerUp : undefined}
      onPointerCancel={interactive ? handlePointerUp : undefined}
    >
      {children}
      {interactive ? (
        <button
          type="button"
          className="panel-resize-handle"
          aria-label="Resize panel"
          onPointerDown={handleResizeStart}
        />
      ) : null}
    </section>
  );
}

export function Toolbar({ title, titleId, children }: ToolbarProps) {
  return (
    <header className="panel-header">
      <VerizonMark />
      <h1 id={titleId}>{title}</h1>
      {children ? <div className="panel-header-actions">{children}</div> : null}
    </header>
  );
}
