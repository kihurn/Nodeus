/**
 * Lazily imported read-only Sample Sandbox / Demo adapter.
 * Keeping this in a separate module ensures Vite code-splits all campus
 * demo fixtures away from the live production bundle.
 */
export { dataService as demoDataService } from "./dataService";
