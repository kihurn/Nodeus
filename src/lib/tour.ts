import type { NodeusRole } from "../shared/auth-roles";
import type { NavTab } from "../types/nodeus";

export interface TourStep {
  title: string;
  body: string;
  /** `data-tour` value of the element to point at; none = card in the middle. */
  target?: string;
  /** Page to open behind the card. */
  tab?: NavTab;
}

const page = (tab: NavTab, title: string, body: string): TourStep => ({
  target: `nav-${tab}`,
  tab,
  title,
  body,
});

/** The guide a user sees, limited to what their role can use. No role = preview without a server. */
export function tourSteps(role: NodeusRole | null, needsMfa: boolean): TourStep[] {
  const canChange = role !== "viewer";
  return [
    {
      title: "Welcome to Nodeus",
      body: "A short look at where everything is. Use Next, or the arrow keys. You can skip it and open it again at any time.",
    },
    page("overview", "Overview", "Start here. It shows what is down right now, what changed, and how each building is doing."),
    page("campus-map", "Campus Map", "Find a building and floor on the map."),
    page("devices", "Devices", "Every switch in one list. Click one to see its status, ports and neighbors. Access points have their own tab."),
    page("topology", "Topology", "How your groups of switches connect. When one fails, you can see what sits behind it."),
    page("ai-diagnostics", "Diagnostics", "Open problems. Take ownership of one, or ask the AI what the likely cause is."),
    page("logs", "Logs", "What happened and when: switches going down, coming back, and changes."),
    ...(canChange
      ? [
          page("add-switch", "Add a switch", "Set up a new switch with a console cable. Pick a preset, such as office or public, and Nodeus fills in the rest."),
          page("changes", "Changes", "Say what you want in plain words and the AI drafts the commands. Nothing reaches a switch until you approve it with your own switch login."),
        ]
      : []),
    page("discovery", "Discovery", "Find switches already on the network and choose which ones to watch."),
    page("addresses", "IP Addresses", "Which addresses are taken and which are free, so you can pick one for the next switch or access point."),
    page("drift", "Drift", "Where the real network differs from the records."),
    page("config-backups", "Config Backups", "Saved switch configs. Compare two versions to see what changed."),
    page(
      "reports",
      "Settings",
      needsMfa
        ? "Do this first: under Account and users, add an authenticator app or passkey. You cannot change anything until you do."
        : role === "admin"
          ? "Your sign-in security, user accounts, the AI and alerts."
          : "Your sign-in security, the AI and alerts.",
    ),
    {
      target: "search",
      title: "Search",
      body: "Jump to any switch, IP address or building. Press / to start typing from anywhere.",
    },
    {
      target: "guide",
      title: "See this again",
      body: "Press this button whenever you want the guide back.",
    },
  ];
}
