import { useRef, useState } from "react";
import { ChevronDown, ChevronUp, Columns3 } from "lucide-react";
import {
  clampWidth,
  MAX_WIDTH,
  minWidth,
  COLUMNS,
  DEFAULT_COLUMNS,
  moveColumn,
  NAME_DETAILS,
  readColumns,
  type ColumnChoice,
  type ColumnId,
  type NameDetail,
} from "../utils/deviceColumns";
import { Dialog } from "./SwitchGroups";

const KEY = "nodeus.device-columns";

/** The user's columns, kept in this browser */
export function useColumns() {
  const [choice, setChoice] = useState<ColumnChoice>(() => {
    try {
      return readColumns(localStorage.getItem(KEY));
    } catch {
      return DEFAULT_COLUMNS;
    }
  });
  const save = (next: ColumnChoice) => {
    setChoice(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Storage is off: the choice lasts until the page is closed
    }
  };
  return [choice, save] as const;
}

export function ColumnsButton({ choice, onChange }: { choice: ColumnChoice; onChange: (next: ColumnChoice) => void }) {
  const [open, setOpen] = useState(false);
  const toggle = (id: ColumnId | NameDetail) =>
    onChange({
      ...choice,
      hidden: choice.hidden.includes(id) ? choice.hidden.filter((x) => x !== id) : [...choice.hidden, id],
    });
  const box = (id: ColumnId | NameDetail, label: string) => (
    <label className="flex flex-1 cursor-pointer items-center gap-2 py-1.5">
      <input type="checkbox" checked={!choice.hidden.includes(id)} onChange={() => toggle(id)} className="accent-ink" />
      {label}
    </label>
  );
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-md border border-strong bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-inset"
      >
        <Columns3 className="h-3 w-3" aria-hidden="true" />
        Columns
      </button>
      {open && (
        <Dialog title="Columns" onClose={() => setOpen(false)}>
          <div className="max-h-[60svh] space-y-4 overflow-y-auto text-xs text-ink">
            <ul className="divide-y divide-hairline/60">
              {choice.order.map((id, i) => (
                <li key={id} className="flex items-center gap-1">
                  {box(id, COLUMNS[id].label)}
                  {([-1, 1] as const).map((by) => (
                    <button
                      key={by}
                      type="button"
                      disabled={i + by < 0 || i + by >= choice.order.length}
                      aria-label={`Move ${COLUMNS[id].label} ${by < 0 ? "up" : "down"}`}
                      onClick={(e) => {
                        // The row can be put back in the page elsewhere, which drops the focus
                        const button = e.currentTarget;
                        onChange({ ...choice, order: moveColumn(choice.order, id, by) });
                        requestAnimationFrame(() => button.focus());
                      }}
                      className="rounded p-1.5 text-ink-soft hover:bg-inset disabled:opacity-30"
                    >
                      {by < 0 ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                  ))}
                </li>
              ))}
            </ul>
            <fieldset>
              <legend className="font-semibold">With the device name</legend>
              {Object.entries(NAME_DETAILS).map(([id, label]) => (
                <div key={id} className="flex">{box(id as NameDetail, label)}</div>
              ))}
            </fieldset>
          </div>
          <div className="flex justify-between gap-2">
            <button
              type="button"
              onClick={() => onChange(DEFAULT_COLUMNS)}
              className="rounded-md border border-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-inset"
            >
              Reset columns
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md bg-ink px-3 py-1.5 text-xs font-medium text-white hover:bg-ink-hover"
            >
              Done
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

/**
 * The edge of a column header: drag it, use the arrow keys, or double-click for the first width.
 * While dragging it changes the page directly, as drawing every row again at each step would lag.
 */
export function ColumnEdge({
  id,
  label,
  width,
  onResize,
}: {
  id: ColumnId | "device";
  label: string;
  width: number;
  /** No width: back to the first one */
  onResize: (width?: number) => void;
}) {
  const drag = useRef<{ x: number; width: number; col: HTMLElement; table: HTMLElement; min: number } | null>(null);
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    d.table.style.minWidth = `${d.min + d.width - width}px`;
    if (d.width !== width) onResize(d.width);
  };
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={`Width of ${label}`}
      aria-valuenow={width}
      aria-valuemin={minWidth(id)}
      aria-valuemax={MAX_WIDTH}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onDoubleClick={() => onResize()}
      onKeyDown={(e) => {
        const by = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
        if (!by) return;
        e.preventDefault();
        onResize(clampWidth(id, width + by));
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        // Otherwise the drag also selects the header text
        e.preventDefault();
        const th = e.currentTarget.closest("th")!;
        const table = th.closest("table")!;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {
          x: e.clientX,
          width,
          col: table.querySelectorAll("col")[th.cellIndex] as HTMLElement,
          table,
          min: parseFloat(table.style.minWidth),
        };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.width = clampWidth(id, width + e.clientX - d.x);
        d.col.style.width = `${d.width}px`;
        // Not smaller before the end: a table scrolled to the right would slide away under the mouse
        d.table.style.minWidth = `${d.min + Math.max(0, d.width - width)}px`;
      }}
      onPointerUp={end}
      onPointerCancel={end}
      className="group absolute inset-y-0 -right-2 z-10 flex w-4 cursor-col-resize touch-none justify-center"
    >
      <span className="my-2 w-px bg-strong transition-colors group-hover:bg-ink group-active:my-0 group-active:w-0.5 group-active:bg-ink" aria-hidden="true" />
    </span>
  );
}
