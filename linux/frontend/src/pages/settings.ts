// Settings: per-phone options (connection, sync, remote input, find my phone, unpair).

import { connectedIds, deviceAction, subscribeDevices, type Reply } from "../store";
import { chip, confirmDialog, emptyState, h, iconButton, pageHeader, textButton, toggle } from "../ui";
import type { Page } from "./page";

const SYNC_OPTIONS: Array<{ value: string; command: string; label: string }> = [
  { value: "toHost", command: "notif-sync-tohost", label: "Phone to computer" },
  { value: "both", command: "notif-sync-both", label: "Both ways" },
  { value: "toClient", command: "notif-sync-toclient", label: "Computer to phone" },
  { value: "none", command: "notif-sync-stop", label: "Off" },
];

function flag(settings: Reply | undefined, name: string, fallback: boolean): boolean {
  return settings && typeof settings[name] === "boolean" ? settings[name] : fallback;
}

function settingRow(title: string, description: string, control: Node): HTMLElement {
  return h("div.q-setting", {},
    h("div.q-grow", {}, h("div.q-setting-title", {}, title), h("div.q-dim", {}, description)),
    h("div.q-setting-control", {}, control),
  );
}

function section(title: string): Node[] {
  return [h("div.q-divider", {}), h("h3.q-section-title", {}, title)];
}

function settingsCard(device: Reply, settings: Reply | undefined, connected: boolean): HTMLElement {
  const id: string = device.peer_device_id;
  const name: string = typeof device.peer_device_name === "string" ? device.peer_device_name : "Unnamed device";
  const act = (command: string, success: string) => void deviceAction(command, id, success);

  const sync = h("select.q-select", { "aria-label": "Notification sync direction" },
    ...SYNC_OPTIONS.map((option) => h("option", { value: option.value }, option.label)));
  const current = typeof settings?.notification_sync === "string" ? settings.notification_sync : "toHost";
  sync.value = SYNC_OPTIONS.some((option) => option.value === current) ? current : "toHost";
  sync.addEventListener("change", () => {
    const option = SYNC_OPTIONS.find((o) => o.value === sync.value);
    if (option) act(option.command, "Notification sync updated");
  });

  const push = iconButton("clipboard", "Send clipboard now", () => act("clipboard-push", "Clipboard sent to your phone"));
  push.disabled = !connected;

  const ping = iconButton("ping", "Ping", () => act("ping", "Ping sent"));
  const ring = iconButton("bell", "Make the phone ring", () => act("ring", "Your phone should be ringing"));
  ping.disabled = !connected;
  ring.disabled = !connected;

  const unpair = textButton("Unpair", async () => {
    const confirmed = await confirmDialog({
      title: `Unpair ${name}?`,
      detail: "This computer and the phone will both forget each other. You'll need to pair again to reconnect.",
      confirm: "Unpair",
      danger: true,
    });
    if (confirmed) act("unpair", "Device unpaired");
  }, "danger");

  return h("article.q-card.q-settings-card", {},
    h("div.q-settings-head", {}, h("div.q-title.q-ellipsis.q-grow", {}, name), chip(connected ? "Connected" : "Offline", connected)),

    ...section("CONNECTION"),
    settingRow("Connect automatically", "Reconnect whenever this phone is nearby",
      toggle(flag(settings, "auto_connect", true), (on) => act(on ? "autoconnect-on" : "autoconnect-off", on ? "Will connect automatically" : "Won't connect automatically"), "Connect automatically")),

    ...section("SYNC"),
    settingRow("Notifications", "Which way notifications travel", sync),
    settingRow("Clipboard sync", "Share copied text automatically",
      h("div.q-inline", {}, push,
        toggle(flag(settings, "clipboard_sync", false), (on) => act(on ? "clipboard-sync-on" : "clipboard-sync-off", on ? "Clipboard sync is on" : "Clipboard sync is off"), "Clipboard sync"))),

    ...section("REMOTE INPUT"),
    settingRow("Remote input", "Let this phone act as a touchpad and keyboard",
      toggle(flag(settings, "input_enabled", false), (on) => act(on ? "input-enable" : "input-disable", on ? "Your phone can control this computer" : "Remote input is off"), "Remote input")),
    settingRow("Always allow remote input", "Turn it on automatically whenever this phone connects",
      toggle(flag(settings, "input_auto", false), (on) => act(on ? "input-auto-on" : "input-auto-off", on ? "Remote input will turn on whenever this phone connects" : "Remote input will need turning on each time"), "Always allow remote input")),

    ...section("FIND MY PHONE"),
    settingRow("Ping or ring", "Needs the phone to be connected", h("div.q-inline", {}, ping, ring)),

    h("div.q-divider", {}),
    settingRow("Unpair", "Forget this phone on both devices", unpair),
  );
}

export function settingsPage(): Page {
  const list = h("div.q-stack", {});
  // Per-device cards and what they were built from. Battery and signal changes
  // are left out on purpose: they arrive every few seconds and must not
  // rebuild (and so close) an open dropdown.
  const cards = new Map<string, { element: HTMLElement; snapshot: string }>();
  let emptyShown = false;

  subscribeDevices((reply) => {
    const devices: Reply[] = Array.isArray(reply?.devices) ? reply!.devices.filter((d: Reply) => typeof d?.peer_device_id === "string") : [];

    if (devices.length === 0) {
      cards.clear();
      emptyShown = true;
      list.replaceChildren(emptyState("settings", "No paired devices", reply === null ? "The Quava daemon isn't running." : "Pair a phone from the Devices page first."));
      return;
    }
    if (emptyShown) {
      list.replaceChildren();
      emptyShown = false;
    }

    const settings: Reply = reply?.device_settings ?? {};
    const connected = connectedIds(reply);
    const seen = new Set<string>();
    let previous: HTMLElement | null = null;

    // Only the card(s) whose device or settings changed are rebuilt, so an
    // open control on another phone's card survives.
    for (const device of devices) {
      const id: string = device.peer_device_id;
      seen.add(id);
      const isConnected = connected.has(id);
      const snapshot = JSON.stringify([isConnected, device, settings[id] ?? null]);
      let entry = cards.get(id);

      if (!entry || entry.snapshot !== snapshot) {
        const element = settingsCard(device, settings[id], isConnected);
        if (entry) entry.element.replaceWith(element);
        else if (previous) previous.after(element);
        else list.prepend(element);
        entry = { element, snapshot };
        cards.set(id, entry);
      }
      previous = entry.element;
    }

    for (const [id, entry] of cards) {
      if (!seen.has(id)) {
        entry.element.remove();
        cards.delete(id);
      }
    }
  });

  return { root: h("section.q-page", {}, pageHeader("Settings", "Options for each paired phone."), list) };
}
