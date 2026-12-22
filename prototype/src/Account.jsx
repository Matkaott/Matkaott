import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  Eye,
  Laptop,
  LockKeyhole,
  LogOut,
  Monitor,
  Smartphone,
  Tablet,
  Trash2,
} from "lucide-react";
import {
  getDevices,
  DEVICE_STORAGE_KEY,
  getLegacyDevices,
  removeDevice as removeStoredDevice,
  saveLegacyDevices,
} from "./devices";
import "./account.css";

const ACCOUNT_STORAGE_PREFIX = "matka-account:";

const starterDevices = [
  {
    id: "web",
    label: "Chrome on Windows",
    detail: "This device",
    seen: "Active now",
    current: true,
    type: "laptop",
    location: "Mumbai, India",
    lastActivity: "Active now",
    streaming: true,
  },
  {
    id: "phone",
    label: "Matka OTT on Android",
    detail: "Mumbai, India",
    seen: "Last active yesterday",
    current: false,
    type: "phone",
    location: "Mumbai, India",
    lastActivity: "Last active yesterday",
  },
];

export const starterHistory = [
  {
    id: "raat-rani",
    title: "Raat Rani",
    detail: "Episode 3 · 12 min left",
    when: "Today",
  },
  {
    id: "last-train",
    title: "The Last Train",
    detail: "Film · 38 min watched",
    when: "Yesterday",
  },
  {
    id: "baarish",
    title: "Baarish",
    detail: "Short film · Finished",
    when: "18 Dec",
  },
];

const defaultAccount = {
  history: starterHistory,
  showContinueWatching: true,
  personalization: true,
  pinProtection: false,
  historyMode: null,
};

function accountStorageKey(accountId) {
  return `${ACCOUNT_STORAGE_PREFIX}${accountId || "anonymous"}`;
}

export function preferencesStorageKey(accountId) {
  return accountId ? accountStorageKey(accountId) : "matka-account";
}

function readAccount(accountId) {
  try {
    const saved = localStorage.getItem(preferencesStorageKey(accountId));
    return saved ? JSON.parse(saved) : {};
  } catch {
    return {};
  }
}

function DeviceIcon({ type }) {
  if (type === "phone") return <Smartphone aria-hidden="true" />;
  if (type === "tablet") return <Tablet aria-hidden="true" />;
  if (type === "monitor") return <Monitor aria-hidden="true" />;
  return <Laptop aria-hidden="true" />;
}

function Switch({ checked, label, onChange }) {
  return (
    <button
      type="button"
      className={`account-switch${checked ? " is-on" : ""}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
    >
      <span />
    </button>
  );
}

export default function Account({
  accountId = "",
  name = "Monthly",
  auto = false,
  onChangePlan,
  onSignOut,
  close,
}) {
  const [account, setAccount] = useState(() => ({
    ...defaultAccount,
    ...readAccount(accountId),
  }));
  const [devices, setDevices] = useState(() => {
    if (accountId) return getDevices(accountId);
    const legacy = getLegacyDevices();
    return legacy ?? starterDevices;
  });
  useEffect(() => {
    if (!accountId) return;
    function refresh(event) {
      if (event.key === DEVICE_STORAGE_KEY) setDevices(getDevices(accountId));
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [accountId]);
  const currentDevice = device => accountId ? device.id === sessionStorage.getItem("matka:current-device") : device.current;
  const [pendingDevice, setPendingDevice] = useState(null);
  const [historyChoice, setHistoryChoice] = useState(null);
  const [notice, setNotice] = useState("");
  const planName = useMemo(() => account.plan || name, [account.plan, name]);
  const deviceCount = devices.length;

  useEffect(() => {
    try {
      localStorage.setItem(
        accountId ? accountStorageKey(accountId) : "matka-account",
        JSON.stringify(accountId ? account : { ...account, devices }),
      );
    } catch {
      // The preview still works when storage is unavailable.
    }
  }, [account, accountId, devices]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(""), 3600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const update = (key, value) => {
    setAccount((current) => ({ ...current, [key]: value }));
  };

  const removeDevice = (id) => {
    const device = devices.find((item) => item.id === id);
    setDevices(
      accountId
        ? removeStoredDevice(accountId, id)
        : saveLegacyDevices(devices.filter((item) => item.id !== id)),
    );
    setPendingDevice(null);
    setNotice(`${device?.label || "Device"} was removed from this account.`);
  };

  const confirmHistory = () => {
    if (!historyChoice) return;
    const removesPersonalization =
      historyChoice === "history-and-recommendations";
    setAccount((current) => ({
      ...current,
      history: [],
      historyMode: historyChoice,
    }));
    setHistoryChoice(null);
    setNotice(
      removesPersonalization
        ? "History and personal recommendation signals cleared."
        : "Visible history cleared. Recommendations were kept.",
    );
  };

  const deviceLabel =
    deviceCount === 1 ? "1 of 2 devices" : `${deviceCount} of 2 devices`;

  return (
    <div className="account-panel">
      <div className="account-heading">
        <div>
          <span className="account-kicker">ACCOUNT</span>
          <h2>My account</h2>
          <p>
            {auto ? "Auto-renewing subscription" : "Prepaid access"} · Preview
            account
          </p>
        </div>
        <div className="account-mark" aria-hidden="true">
          M
        </div>
      </div>

      <section
        className="account-section account-plan"
        aria-labelledby="account-plan-title"
      >
        <div className="account-section-heading">
          <div>
            <span className="account-label">Current plan</span>
            <h3 id="account-plan-title">{planName}</h3>
          </div>
          <span className="account-status">
            <Check size={13} /> Active
          </span>
        </div>
        <p>
          {auto
            ? "Renews automatically · Cancel anytime"
            : "Prepaid access · No automatic renewal"}
        </p>
        <button
          type="button"
          className="account-link"
          onClick={() => {
            onChangePlan?.();
            close?.();
          }}
        >
          Change plan <ChevronRight size={17} />
        </button>
      </section>

      <section
        className="account-section"
        aria-labelledby="account-devices-title"
      >
        <div className="account-section-heading">
          <div>
            <span className="account-label">Access</span>
            <h3 id="account-devices-title">Signed-in devices</h3>
          </div>
          <span className="account-count">{deviceLabel}</span>
        </div>
        <p className="account-section-copy">
          Two devices can stay signed in. Only one can play at a time.
        </p>
        <div className="account-devices">
          {devices.map((device) => (
            <div className="account-device" key={device.id}>
              <span className="account-device-icon">
                <DeviceIcon type={device.type} />
              </span>
              <div className="account-device-copy">
                <strong>{device.label}</strong>
                <small>
                  {currentDevice(device)
                    ? `${device.location} · ${device.streaming ? "Currently streaming" : "Active now"}`
                    : `${device.location} · ${device.lastActivity}${device.streaming ? " · Currently streaming" : ""}`}
                </small>
              </div>
              {currentDevice(device) ? (
                <span className="account-current">Current</span>
              ) : (
                <button
                  type="button"
                  className="account-remove"
                  onClick={() => setPendingDevice(device.id)}
                  aria-label={`Remove ${device.label}`}
                >
                  Remove
                </button>
              )}
              {pendingDevice === device.id && (
                <div
                  className="account-confirm account-device-confirm"
                  role="alertdialog"
                  aria-label="Confirm device removal"
                >
                  <strong>Remove this device?</strong>
                  <p>
                    It will be signed out and can be added again after
                    verification.
                  </p>
                  <div className="account-confirm-actions">
                    <button
                      type="button"
                      className="account-secondary"
                      onClick={() => setPendingDevice(null)}
                    >
                      Keep device
                    </button>
                    <button
                      type="button"
                      className="account-danger"
                      onClick={() => removeDevice(device.id)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
          {!devices.length && (
            <p className="account-empty">
              No devices are signed in. This preview does not contact a server.
            </p>
          )}
        </div>
      </section>

      <section
        className="account-section"
        aria-labelledby="account-privacy-title"
      >
        <div className="account-section-heading">
          <div>
            <span className="account-label">Your choices</span>
            <h3 id="account-privacy-title">Privacy</h3>
          </div>
          <LockKeyhole
            size={17}
            className="account-heading-icon"
            aria-hidden="true"
          />
        </div>
        <div className="account-toggles">
          <div className="account-toggle-row">
            <span className="account-toggle-icon">
              <Eye size={17} />
            </span>
            <div>
              <strong>Show titles in Continue Watching</strong>
              <small>
                Turn off to hide your viewing progress from both devices.
              </small>
            </div>
            <Switch
              checked={account.showContinueWatching}
              label="Show titles in Continue Watching"
              onChange={() =>
                update("showContinueWatching", !account.showContinueWatching)
              }
            />
          </div>
          <div className="account-toggle-row">
            <span className="account-toggle-icon">
              <span className="account-spark" aria-hidden="true">
                ✦
              </span>
            </span>
            <div>
              <strong>Personalized recommendations</strong>
              <small>Use your viewing activity to shape recommendations.</small>
            </div>
            <Switch
              checked={account.personalization}
              label="Personalized recommendations"
              onChange={() =>
                update("personalization", !account.personalization)
              }
            />
          </div>
          <div className="account-toggle-row">
            <span className="account-toggle-icon">
              <LockKeyhole size={17} />
            </span>
            <div>
              <strong>Profile PIN</strong>
              <small>
                Ask for a PIN before opening this account on a new device.
              </small>
            </div>
            <Switch
              checked={account.pinProtection}
              label="Profile PIN"
              onChange={() => update("pinProtection", !account.pinProtection)}
            />
          </div>
        </div>
      </section>

      <section
        className="account-section account-history"
        aria-labelledby="account-history-title"
      >
        <div className="account-section-heading">
          <div>
            <span className="account-label">Shared across devices</span>
            <h3 id="account-history-title">Viewing history</h3>
          </div>
          <Trash2
            size={17}
            className="account-heading-icon"
            aria-hidden="true"
          />
        </div>
        {account.history.length ? (
          <div className="account-history-list">
            {account.history.map((item) => (
              <div className="account-history-item" key={item.id}>
                <span className="account-history-art" aria-hidden="true" />
                <div>
                  <strong>{item.title}</strong>
                  <small>{item.detail}</small>
                </div>
                <time>{item.when}</time>
              </div>
            ))}
          </div>
        ) : (
          <p className="account-empty">
            Visible history is clear. Explicit My List entries are unaffected.
          </p>
        )}
        <p className="account-history-intro">
          Choose what clearing means. These actions apply to your signed-in
          devices.
        </p>
        <div className="account-history-choices">
          <button
            type="button"
            className="account-history-choice"
            onClick={() => setHistoryChoice("visible-only")}
          >
            <span>
              <strong>Hide visible history</strong>
              <small>
                Remove titles from history and Continue Watching, but keep
                recommendation signals.
              </small>
            </span>
            <ChevronRight size={18} />
          </button>
          <button
            type="button"
            className="account-history-choice"
            onClick={() => setHistoryChoice("history-and-recommendations")}
          >
            <span>
              <strong>Clear history and personalization</strong>
              <small>
                Remove titles and their influence on your personal
                recommendations.
              </small>
            </span>
            <ChevronRight size={18} />
          </button>
        </div>
        {historyChoice && (
          <div
            className="account-confirm"
            role="alertdialog"
            aria-label="Confirm history choice"
          >
            <strong>
              {historyChoice === "visible-only"
                ? "Hide all visible history?"
                : "Clear history and personalization?"}
            </strong>
            <p>
              {historyChoice === "visible-only"
                ? "Your titles disappear from visible history and Continue Watching. Recommendation signals stay separate."
                : "Your titles and personal recommendation signals are removed. Anonymous aggregate reporting is unaffected."}
            </p>
            <div className="account-confirm-actions">
              <button
                type="button"
                className="account-secondary"
                onClick={() => setHistoryChoice(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="account-danger"
                onClick={confirmHistory}
              >
                Confirm clear
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="account-footer">
        <button
          type="button"
          className="account-signout"
          onClick={() => {
            onSignOut?.();
            close?.();
          }}
        >
          <LogOut size={17} /> Sign out
        </button>
        <span>Changes are saved for this demo account</span>
      </div>

      {notice && (
        <div className="account-notice" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
