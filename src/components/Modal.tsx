import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * Native modal dialog: the browser moves focus in, keeps it there and gives it back on close,
 * and Escape reaches only the dialog on top.
 */
export function Modal({
  label,
  onClose,
  className = "",
  children,
}: {
  label: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Layout effect: close() must run while the dialog is still in the page, or focus is not returned
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      // The browser may close it anyway (Escape twice); a re-opened dialog is not closed
      onClose={(e) => {
        e.stopPropagation();
        if (!ref.current?.open) onClose();
      }}
      // Keep page shortcuts such as "/" and J/K quiet while it is open
      onKeyDown={(e) => e.stopPropagation()}
      // clip, not hidden: focus moves to a panel that is still sliding in, and hidden would scroll along with it
      className="fixed inset-0 z-50 m-0 h-dvh max-h-none w-screen max-w-none overflow-clip bg-transparent p-0 backdrop:bg-transparent"
    >
      <div className={`h-full w-full ${className}`}>{children}</div>
    </dialog>
  );
}
