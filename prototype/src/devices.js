/**
 * Local-only device sessions for the viewer prototype.
 *
 * Production will get this data from the sign-in/session API. Keeping the
 * records keyed by account here is important: a second demo phone must never
 * inherit the devices from the previous demo account in this browser.
 */
export const DEVICE_STORAGE_KEY = "matka:demo-devices:1";
export const LEGACY_ACCOUNT_STORAGE_KEY = "matka-account";
export const DEVICE_ADMISSION_MODE_KEY = "matka:admission-mode";
export const MAX_DEVICES = 2;

const fallbackStorage = () => globalThis.localStorage;

function readStore(storage = fallbackStorage()) {
  try {
    const raw = storage?.getItem(DEVICE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

function writeStore(store, storage = fallbackStorage()) {
  try {
    storage?.setItem(DEVICE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // The preview remains usable if storage is blocked or full.
  }
  return store;
}

export function normalizeDevice(device = {}) {
  return {
    id: String(device.id || "device"),
    label: device.label || "Unknown device",
    type: device.type || "laptop",
    location: device.location || device.detail || "India",
    lastActivity: device.lastActivity || device.seen || "Last active recently",
    current: Boolean(device.current),
    streaming: Boolean(device.streaming),
  };
}

export const demoDevices = {
  web: normalizeDevice({
    id: "web-current",
    label: "Chrome on Windows",
    type: "laptop",
    location: "Mumbai, India",
    lastActivity: "Active now",
    current: true,
    streaming: true,
  }),
  phone: normalizeDevice({
    id: "android-phone",
    label: "Matka OTT on Android",
    type: "phone",
    location: "Mumbai, India",
    lastActivity: "Last active yesterday",
  }),
};

export const demoIncomingDevices = {
  new: normalizeDevice({
    id: "web-current",
    label: "Chrome on Windows",
    type: "laptop",
    location: "Mumbai, India",
    lastActivity: "Active now",
    current: true,
  }),
  third: normalizeDevice({
    id: "ipad-third",
    label: "Safari on iPad",
    type: "tablet",
    location: "Pune, India",
    lastActivity: "Active now",
    current: true,
  }),
};

// The direct #home preview predates account-scoped sessions. Keep its sample
// account working while signed-in accounts use the isolated store above.
export function getLegacyDevices(storage = fallbackStorage()) {
  try {
    const saved = storage?.getItem(LEGACY_ACCOUNT_STORAGE_KEY);
    const account = saved ? JSON.parse(saved) : {};
    return Array.isArray(account?.devices)
      ? account.devices.slice(0, MAX_DEVICES).map(normalizeDevice)
      : null;
  } catch {
    return null;
  }
}

export function saveLegacyDevices(devices, storage = fallbackStorage()) {
  let account = {};
  try {
    const saved = storage?.getItem(LEGACY_ACCOUNT_STORAGE_KEY);
    account = saved ? JSON.parse(saved) || {} : {};
  } catch {
    account = {};
  }
  account.devices = devices.slice(0, MAX_DEVICES).map(normalizeDevice);
  try {
    storage?.setItem(LEGACY_ACCOUNT_STORAGE_KEY, JSON.stringify(account));
  } catch {
    // The preview remains usable if storage is blocked or full.
  }
  return account.devices;
}

export function getDevices(accountId, storage = fallbackStorage()) {
  if (!accountId) return [];
  const records = readStore(storage);
  const devices = Array.isArray(records[accountId])
    ? records[accountId]
    : Object.values(demoDevices);
  return devices.slice(0, MAX_DEVICES).map(normalizeDevice);
}

export function saveDevices(accountId, devices, storage = fallbackStorage()) {
  if (!accountId) return [];
  const next = devices.slice(0, MAX_DEVICES).map(normalizeDevice);
  const records = readStore(storage);
  records[accountId] = next;
  writeStore(records, storage);
  return next;
}

export function deviceLimitReached(accountId, storage = fallbackStorage()) {
  return getDevices(accountId, storage).length >= MAX_DEVICES;
}

/** Add the incoming device, or atomically replace one existing session. */
export function admitDevice(
  accountId,
  incoming,
  replaceId = null,
  storage = fallbackStorage(),
) {
  const current = getDevices(accountId, storage);
  const incomingDevice = normalizeDevice(incoming);
  const existingIncoming = current.find(
    (device) => device.id === incomingDevice.id,
  );
  if (current.length >= MAX_DEVICES && !replaceId && !existingIncoming) {
    return { ok: false, reason: "limit", devices: current };
  }
  if (replaceId && !current.some((device) => device.id === replaceId)) {
    return { ok: false, reason: "missing", devices: current };
  }

  const retained = current.filter(
    (device) => device.id !== replaceId && device.id !== incomingDevice.id,
  );
  const nextIncoming = normalizeDevice({
    ...incomingDevice,
    current: true,
    streaming: false,
    lastActivity: "Active now",
  });
  const next = [
    ...retained.map((device) => ({
      ...device,
      current: false,
    })),
    nextIncoming,
  ].slice(-MAX_DEVICES);
  return {
    ok: true,
    replaced: replaceId,
    devices: saveDevices(accountId, next, storage),
  };
}

export function removeDevice(accountId, deviceId, storage = fallbackStorage()) {
  const current = getDevices(accountId, storage);
  return saveDevices(
    accountId,
    current.filter((device) => device.id !== deviceId),
    storage,
  );
}
