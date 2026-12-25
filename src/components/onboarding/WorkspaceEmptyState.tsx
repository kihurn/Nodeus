import { Compass, FileDiff, GitBranch, History, Radar, Server } from "lucide-react";

interface WorkspaceEmptyStateProps {
  kind: "overview" | "devices" | "topology" | "drift" | "config-backups";
  onPrimaryAction?: () => void;
  onSecondaryAction?: () => void;
}

export function WorkspaceEmptyState({
  kind,
  onPrimaryAction,
  onSecondaryAction,
}: WorkspaceEmptyStateProps) {
  const config = {
    devices: {
      Icon: Server,
      title: "No managed devices yet",
      description:
        "Approve discovered switches, routers, or access points from your first network scan to populate the live inventory table.",
      primaryLabel: "Start Network Scan",
    },
    overview: {
      Icon: Radar,
      title: "Nothing is being watched yet",
      description:
        "Setup has four short steps: subnets, a read-only login, a scan, and your approval. No sample switches are shown here.",
      primaryLabel: "Start setup",
    },
    topology: {
      Icon: GitBranch,
      title: "Topology awaits your first uplink crawl",
      description:
        "Parent-child hierarchies and LLDP/CDP links appear automatically once discovered devices are approved into live inventory.",
      primaryLabel: "Start Network Scan",
    },
    drift: {
      Icon: FileDiff,
      title: "No configuration drift findings yet",
      description:
        "Baseline diffs and drift alerts begin after read-only SSH credentials are verified and at least one device is approved.",
      primaryLabel: "Configure Discovery",
    },
    "config-backups": {
      Icon: History,
      title: "No configuration snapshots captured yet",
      description:
        "Automated read-only running-config backups begin once SSH credentials pass preflight and at least one managed device is approved.",
      primaryLabel: "Configure Discovery",
    },
  }[kind];

  const { Icon } = config;

  return (
    <div className="rounded-lg border border-[#e8e8ec] bg-white nodeus-stagger px-6 py-12 text-center space-y-4">
      <div className="mx-auto h-10 w-10 rounded-lg border border-[#e8e8ec] bg-[#fafafa] flex items-center justify-center">
        <Icon className="h-5 w-5 text-[#52525b] nodeus-status-degraded" aria-hidden="true" />
      </div>
      <div className="max-w-md mx-auto space-y-1.5">
        <h2 className="text-sm font-semibold text-[#0e0e10]">{config.title}</h2>
        <p className="text-xs text-[#52525b] leading-relaxed">{config.description}</p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
        {onPrimaryAction && (
          <button
            type="button"
            onClick={onPrimaryAction}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0e0e10] px-4 py-2 text-xs font-medium text-white hover:bg-[#27272a] transition-colors whitespace-nowrap"
          >
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{config.primaryLabel}</span>
          </button>
        )}
        {onSecondaryAction && (
          <button
            type="button"
            onClick={onSecondaryAction}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#e8e8ec] bg-white px-4 py-2 text-xs font-medium text-[#0e0e10] hover:bg-[#fafafa] transition-colors whitespace-nowrap"
          >
            <span>Explore Sample Sandbox</span>
          </button>
        )}
      </div>
    </div>
  );
}
