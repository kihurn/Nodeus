import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TourStep } from "../lib/tour";
import type { NavTab } from "../types/nodeus";

interface GuidedTourProps {
  steps: TourStep[];
  onOpenTab: (tab: NavTab) => void;
  onClose: () => void;
}

const CARD_WIDTH = 340;
const GAP = 20;

/** The visible element for a step. The sidebar is hidden on small screens, so it can be missing. */
function findTarget(target?: string): DOMRect | null {
  if (!target) return null;
  for (const el of document.querySelectorAll(`[data-tour="${target}"]`)) {
    el.scrollIntoView({ block: "nearest" });
    const rect = el.getBoundingClientRect();
    if (rect.width > 0) return rect;
  }
  return null;
}

export function GuidedTour({ steps, onOpenTab, onClose }: GuidedTourProps) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [cardHeight, setCardHeight] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const step = steps[index];
  const last = index === steps.length - 1;

  // Before the placing effect below: a closed dialog has no size to measure
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    nextRef.current?.focus();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    if (step.tab) onOpenTab(step.tab);
    // Only when the step changes: the parent passes a new function on every render
  }, [index]);

  useLayoutEffect(() => {
    const place = () => {
      setRect(findTarget(step.target));
      setCardHeight(cardRef.current?.offsetHeight ?? 0);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [step.target]);

  const go = (by: number) => setIndex((i) => Math.min(steps.length - 1, Math.max(0, i + by)));

  // Beside a sidebar item, under a header item, otherwise in the middle
  const width = Math.min(CARD_WIDTH, window.innerWidth - 24);
  const clamp = (value: number, max: number) => Math.max(12, Math.min(value, max));
  const maxLeft = window.innerWidth - width - 12;
  const maxTop = window.innerHeight - cardHeight - 12;
  const beside = rect !== null && rect.right + GAP + width < window.innerWidth;
  const position = !rect
    ? { left: (window.innerWidth - width) / 2, top: clamp((window.innerHeight - cardHeight) / 2, maxTop) }
    : beside && rect.left < 240
      ? { left: rect.right + GAP, top: clamp(rect.top - 12, maxTop) }
      : {
          left: clamp(rect.left + rect.width / 2 - width / 2, maxLeft),
          top: clamp(rect.bottom + GAP, maxTop),
        };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="tour-title"
      aria-describedby="tour-body"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        // Keep page shortcuts such as "/" quiet while the guide is open
        e.stopPropagation();
        if (e.key === "ArrowRight") go(1);
        if (e.key === "ArrowLeft") go(-1);
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-transparent p-0 backdrop:bg-transparent"
    >
      {rect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-lg ring-2 ring-[#fcbd1c] shadow-[0_0_0_9999px_rgba(23,22,20,0.55)]"
          style={{
            left: rect.left - 4,
            top: rect.top - 4,
            width: rect.width + 8,
            height: rect.height + 8,
          }}
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 bg-[#17171a]/55" />
      )}

      <div
        ref={cardRef}
        className="fixed rounded-lg border border-[#d7d7db] bg-white p-5 text-[#0e0e10] shadow-xl"
        style={{ ...position, width }}
      >
        <div aria-live="polite">
          <div key={index} className="nodeus-fade-in">
            <p className="font-mono text-[11px] tabular-nums text-[#6e6a62]">
              {index + 1} of {steps.length}
            </p>
            <h2 id="tour-title" className="mt-1 text-base font-semibold tracking-tight">
              {step.title}
            </h2>
            <p id="tour-body" className="mt-1.5 text-[13px] leading-relaxed text-[#54514b]">
              {step.body}
            </p>
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className={`rounded-md px-2 py-1.5 text-xs text-[#6e6a62] hover:text-[#0e0e10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70 ${last ? "invisible" : ""}`}
          >
            Skip
          </button>
          <div className="flex gap-2">
            {index > 0 && (
              <button
                type="button"
                onClick={() => go(-1)}
                className="rounded-md border border-[#d7d7db] bg-white px-3 py-1.5 text-xs font-medium hover:bg-[#f0f0f1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
              >
                Back
              </button>
            )}
            <button
              ref={nextRef}
              type="button"
              onClick={() => (last ? onClose() : go(1))}
              className="rounded-md border border-[#0e0e10] bg-[#0e0e10] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2a2a2e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#fcbd1c]/70"
            >
              {last ? "Done" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
