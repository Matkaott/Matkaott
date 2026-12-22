import test from "node:test";
import assert from "node:assert/strict";
import {
  admitDevice,
  deviceLimitReached,
  getDevices,
  removeDevice,
  saveDevices,
} from "../src/devices.js";

function storage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
  };
}

const web = {
  id: "web",
  label: "Chrome on Windows",
  type: "laptop",
  location: "Mumbai, India",
  lastActivity: "Active now",
  current: true,
  streaming: true,
};
const phone = {
  id: "phone",
  label: "Matka OTT on Android",
  type: "phone",
  location: "Mumbai, India",
  lastActivity: "Last active yesterday",
};

test("device sessions are isolated by demo account", () => {
  const store = storage();
  saveDevices("account-a", [web], store);
  saveDevices("account-b", [phone], store);

  assert.equal(getDevices("account-a", store)[0].label, web.label);
  assert.equal(getDevices("account-b", store)[0].label, phone.label);
  assert.equal(
    getDevices("account-c", store).some((d) => d.id === "web"),
    false,
  );
});

test("a device is admitted when the account has a free slot", () => {
  const store = storage();
  saveDevices("account-a", [web], store);
  const result = admitDevice("account-a", phone, null, store);

  assert.equal(result.ok, true);
  assert.equal(result.devices.length, 2);
  assert.equal(result.devices.at(-1).current, true);
  assert.equal(result.devices.at(-1).streaming, false);
  assert.equal(deviceLimitReached("account-a", store), true);
});

test("a full account requires a replacement and replacement stops playback", () => {
  const store = storage();
  saveDevices("account-a", [web, phone], store);
  const incoming = {
    ...phone,
    id: "tablet",
    label: "Matka OTT on iPad",
    type: "tablet",
  };

  assert.equal(admitDevice("account-a", incoming, null, store).ok, false);
  const result = admitDevice("account-a", incoming, "web", store);

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.devices.map((device) => device.id),
    ["phone", "tablet"],
  );
  assert.equal(result.devices[0].streaming, false);
  assert.equal(result.replaced, "web");
});

test("removing a device makes a slot available without touching another account", () => {
  const store = storage();
  saveDevices("account-a", [web, phone], store);
  saveDevices("account-b", [web], store);
  removeDevice("account-a", "phone", store);

  assert.equal(deviceLimitReached("account-a", store), false);
  assert.equal(getDevices("account-b", store).length, 1);
});
