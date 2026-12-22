import React, { useMemo, useState } from "react";
import { Laptop, Monitor, Smartphone, Tablet } from "lucide-react";
import {
  admitDevice,
  demoIncomingDevices,
  getDevices,
  MAX_DEVICES,
} from "./devices";
import "./devices.css";

function DeviceIcon({ type }) {
  if (type === "phone") return <Smartphone aria-hidden="true" />;
  if (type === "tablet") return <Tablet aria-hidden="true" />;
  if (type === "monitor") return <Monitor aria-hidden="true" />;
  return <Laptop aria-hidden="true" />;
}

function DeviceCard({ device, selectable, selected, onSelect }) {
  return (
    <label className={`device-admission-card${selected ? " is-selected" : ""}`}>
      {selectable && (
        <input
          type="radio"
          name="device-to-remove"
          value={device.id}
          checked={selected}
          onChange={onSelect}
          aria-label={`Sign out ${device.label}`}
        />
      )}
      <span className="device-admission-icon">
        <DeviceIcon type={device.type} />
      </span>
      <span className="device-admission-copy">
        <strong>{device.label}</strong>
        <small>
          {device.location} · {device.lastActivity}
        </small>
        {device.streaming && (
          <em className="device-streaming">Currently streaming</em>
        )}
      </span>
    </label>
  );
}

export default function DeviceAdmission({
  accountId,
  mode = "third",
  onAdmitted,
  onCancel,
}) {
  const incoming = demoIncomingDevices[mode] || demoIncomingDevices.third;
  const [devices, setDevices] = useState(() => getDevices(accountId));
  const [replaceId, setReplaceId] = useState(null);
  const [error, setError] = useState("");
  const full = devices.length >= MAX_DEVICES;
  const selected = useMemo(
    () => devices.find((device) => device.id === replaceId),
    [devices, replaceId],
  );

  const admit = () => {
    const result = admitDevice(accountId, incoming, full ? replaceId : null);
    if (!result.ok) {
      setError(
        result.reason === "missing"
          ? "That device is no longer signed in. Refresh and try again."
          : "Two devices are already signed in.",
      );
      setDevices(result.devices);
      setReplaceId(null);
      return;
    }
    onAdmitted?.(result.devices, result.replaced);
  };

  return (
    <div className="device-admission" aria-labelledby="device-admission-title">
      <span className="device-admission-kicker">NEW DEVICE</span>
      <h2 id="device-admission-title">
        {full ? "Choose a device to sign out" : "Add this device?"}
      </h2>
      <p className="device-admission-intro">
        {full
          ? `Two devices are signed in. Choose one to replace with ${incoming.label}. Its playback will stop. The other device stays signed in.`
          : "This device will stay signed in on your account. You can use up to two devices and one stream at a time."}
      </p>
      <div className="device-admission-list">
        {devices.map((device) => (
          <DeviceCard
            key={device.id}
            device={device}
            selectable={full}
            selected={replaceId === device.id}
            onSelect={() => {
              setError("");
              setReplaceId(device.id);
            }}
          />
        ))}
        {!full && <DeviceCard device={incoming} />}
      </div>
      {full && selected?.streaming && (
        <p className="device-admission-warning" role="status">
          {selected.label} is currently streaming. Signing it out will stop
          playback there.
        </p>
      )}
      {error && (
        <p className="device-admission-error" role="alert">
          {error}
        </p>
      )}
      <div className="device-admission-actions">
        <button
          type="button"
          className="device-admission-cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="device-admission-confirm"
          disabled={full && !replaceId}
          onClick={admit}
        >
          {full ? "Sign out & add device" : "Add device"}
        </button>
      </div>
    </div>
  );
}
