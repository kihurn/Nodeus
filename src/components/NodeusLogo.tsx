interface NodeusLogoProps {
  compact?: boolean;
  tone?: "dark" | "light";
  className?: string;
}

export function NodeusLogo({
  compact = false,
  tone = "light",
  className = "",
}: NodeusLogoProps) {
  const isDark = tone === "dark";

  return (
    <span className={`flex w-fit items-center gap-2.5 shrink-0 ${className}`}>
      <img
        src="/icon.svg"
        alt="Nodeus"
        className={compact ? "h-7 w-7 shrink-0 object-contain" : "h-8 w-8 shrink-0 object-contain"}
      />
      <span className="flex flex-col justify-center leading-none">
        <span
          className={`font-display font-bold tracking-[-0.03em] leading-none whitespace-nowrap ${
            compact ? "text-[17px]" : "text-[20px]"
          } ${isDark ? "text-side-ink" : "text-ink"}`}
        >
          Nodeus
        </span>
        {!compact && (
          <span className={`mt-1 font-mono text-[9.5px] font-medium tracking-[0.14em] uppercase leading-none whitespace-nowrap ${isDark ? "text-faint" : "text-ink-muted"}`}>
            NETWORK DIAGNOSTICS
          </span>
        )}
      </span>
    </span>
  );
}
