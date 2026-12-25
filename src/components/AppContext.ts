import { createContext, useContext } from "react";
import type { AiGatewayConfig, CampusLogEntry } from "../types/nodeus";

/** What deep components need to know about the signed-in user and the data they show. */
export interface AppInfo {
  userName: string;
  /** False for viewers in live mode: the server answers 403 to every change */
  canOperate: boolean;
  isLive: boolean;
  logs: CampusLogEntry[];
  aiGateway: AiGatewayConfig;
  sshInterval: string;
}

export const AppContext = createContext<AppInfo>({
  userName: "",
  canOperate: true,
  isLive: false,
  logs: [],
  aiGateway: { enabled: false, target: "none", status: "disabled", endpointUrl: "" },
  sshInterval: "5m",
});

export const useAppInfo = () => useContext(AppContext);
