import { useState, type FormEvent } from "react";
import { ActionError, useAction } from "../hooks/useAction";
import type { DeviceRole, SwitchDevice } from "../types/nodeus";
import { ROLE_LABELS } from "../utils/hostnameParser";

const AUTO = "";

/** What a switch is, and what it hangs from. */
export function PlaceForm({
  device,
  devices,
  onSave,
  onClose,
}: {
  device: SwitchDevice;
  devices: SwitchDevice[];
  /** uplink null: as the neighbours show it */
  onSave: (role: DeviceRole, uplink: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [role, setRole] = useState(device.role);
  const [uplink, setUplink] = useState(device.uplinkByHand ? (device.uplinkParentId ?? AUTO) : AUTO);
  const action = useAction();
  const field =
    "mt-1 w-full rounded-md border border-[#d7d7db] bg-white px-2.5 py-1.5 text-xs text-[#0e0e10] focus:border-[#c4c4ca] focus:outline-none focus:ring-2 focus:ring-[#fcbd1c]/70";
  const others = devices.filter((d) => d.id !== device.id && d.role !== "ap");
  const options = (list: SwitchDevice[]) =>
    list
      .sort((a, b) => a.hostname.localeCompare(b.hostname, "en", { numeric: true }))
      .map((d) => (
        <option key={d.id} value={d.id}>
          {d.hostname}
        </option>
      ));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await action.run(() => onSave(role, uplink || null))) onClose();
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      <h3 className="text-xs font-semibold text-[#0e0e10]">Place in the network</h3>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className="block text-[11px] font-medium text-[#54514b]">
          Role
          <select value={role} onChange={(e) => setRole(e.target.value as DeviceRole)} className={field}>
            {Object.entries(ROLE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-[11px] font-medium text-[#54514b]">
          Uplink
          <select value={uplink} onChange={(e) => setUplink(e.target.value)} className={field}>
            <option value={AUTO}>Automatic, from LLDP</option>
            <optgroup label="Core switches">{options(others.filter((d) => d.role === "core"))}</optgroup>
            <optgroup label="Other devices">{options(others.filter((d) => d.role !== "core"))}</optgroup>
          </select>
        </label>
      </div>
      <p className="text-[11px] text-[#6e6a62]">
        Choose an uplink only for a link the switches cannot see themselves, like one over a provider. Nothing changes on the switch.
      </p>
      <ActionError error={action.error} />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-[#d7d7db] bg-white px-2.5 py-1 text-xs font-medium text-[#54514b] hover:text-[#0e0e10]"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={action.busy}
          className="rounded-md border border-[#0e0e10] bg-[#0e0e10] px-3 py-1 text-xs font-medium text-white hover:bg-[#2a2a2e] disabled:opacity-60"
        >
          Save
        </button>
      </div>
    </form>
  );
}
