// Settings, grouped by feature: connection, notifications, clipboard, remote
// input, SSH, find my phone and the device itself. Most options belong to one
// phone and come with the shared device list; notification filters apply to
// every phone and are fetched separately.

import { icon, type IconKind } from "../icons";
import {
    connectedIds,
    refreshDevices,
    request,
    subscribeDevices,
    type Reply,
} from "../store";
import {
    chip,
    confirmDialog,
    emptyState,
    errorText,
    h,
    pageHeader,
    sentence,
    textButton,
    toast,
    toggle,
} from "../ui";
import type { Page } from "./page";

/* ---- Option tables ------------------------------------------------------- */

const SYNC_OPTIONS: Array<{ value: string; command: string; label: string }> = [
    {
        value: "toHost",
        command: "notif-sync-tohost",
        label: "Phone to computer",
    },
    { value: "both", command: "notif-sync-both", label: "Both ways" },
    {
        value: "toClient",
        command: "notif-sync-toclient",
        label: "Computer to phone",
    },
    { value: "none", command: "notif-sync-stop", label: "Off" },
];

const SILENT_OPTIONS: Array<{ value: string; label: string }> = [
    { value: "preserve", label: "Show without sound" },
    { value: "normal", label: "Show like any other" },
    { value: "drop", label: "Don't show" },
];

/** Android Notification.category values worth muting, with friendly names. */
const CATEGORIES: Array<{ value: string; label: string }> = [
    { value: "promo", label: "Promotions" },
    { value: "social", label: "Social" },
    { value: "recommendation", label: "Suggestions" },
    { value: "msg", label: "Messages" },
    { value: "email", label: "Email" },
    { value: "event", label: "Calendar" },
    { value: "reminder", label: "Reminders" },
    { value: "progress", label: "Progress" },
    { value: "transport", label: "Media playback" },
    { value: "service", label: "Background services" },
    { value: "status", label: "Status" },
    { value: "sys", label: "System" },
];

const SECTIONS: Array<{ id: string; title: string; icon: IconKind }> = [
    { id: "connection", title: "Connection", icon: "link" },
    { id: "notifications", title: "Notifications", icon: "bell" },
    { id: "clipboard", title: "Clipboard", icon: "clipboard" },
    { id: "input", title: "Remote input", icon: "keyboard" },
    { id: "ssh", title: "SSH", icon: "terminal" },
    { id: "find", title: "Find my phone", icon: "ping" },
    { id: "device", title: "Device", icon: "phone" },
];

/* ---- Building blocks ----------------------------------------------------- */

function flag(
    settings: Reply | undefined,
    name: string,
    fallback: boolean,
): boolean {
    return settings && typeof settings[name] === "boolean"
        ? settings[name]
        : fallback;
}

function settingRow(
    title: string,
    description: string,
    control: Node | null,
): HTMLElement {
    return h(
        "div.q-setting",
        {},
        h(
            "div.q-grow",
            {},
            h("div.q-setting-title", {}, title),
            h("div.q-dim", {}, description),
        ),
        control ? h("div.q-setting-control", {}, control) : null,
    );
}

function sectionCard(
    id: string,
    subtitle: string,
    ...rows: Array<Node | null>
): HTMLElement {
    const meta = SECTIONS.find((s) => s.id === id)!;
    return h(
        "article.q-card.q-settings-card",
        { id: `settings-${id}` },
        h(
            "header.q-settings-head",
            {},
            h("span.q-settings-icon", {}, icon(meta.icon, 18)),
            h(
                "div.q-grow",
                {},
                h("div.q-title", {}, meta.title),
                h("div.q-dim", {}, subtitle),
            ),
        ),
        ...rows,
    );
}

function select(
    label: string,
    options: Array<{ value: string; label: string }>,
    value: string,
    onChange: (value: string) => void,
): HTMLSelectElement {
    const element = h(
        "select.q-select",
        { "aria-label": label },
        ...options.map((o) => h("option", { value: o.value }, o.label)),
    );
    element.value = options.some((o) => o.value === value)
        ? value
        : options[0].value;
    element.addEventListener("change", () => onChange(element.value));
    return element;
}

/** A switch that flips back if the daemon refuses the change. */
function settingToggle(
    label: string,
    checked: boolean,
    commands: [on: string, off: string],
    messages: [on: string, off: string],
    send: (command: string, success: string) => Promise<boolean>,
): HTMLLabelElement {
    const control = toggle(
        checked,
        async (on) => {
            const ok = await send(
                on ? commands[0] : commands[1],
                on ? messages[0] : messages[1],
            );
            if (!ok) control.querySelector("input")!.checked = !on;
        },
        label,
    );
    return control;
}

/* ---- Notification filters (shared by every phone) ------------------------ */

type Filters = {
    MutedApps: string[];
    OnlyApps: string[];
    MutedCategories: string[];
    Silent: string;
};

function readFilters(raw: Reply | undefined): Filters {
    const list = (value: unknown): string[] =>
        Array.isArray(value)
            ? value.filter((v): v is string => typeof v === "string")
            : [];
    // Go encodes these fields under their struct names.
    return {
        MutedApps: list(raw?.MutedApps ?? raw?.muted_apps),
        OnlyApps: list(raw?.OnlyApps ?? raw?.only_apps),
        MutedCategories: list(raw?.MutedCategories ?? raw?.muted_categories),
        Silent: String(raw?.Silent ?? raw?.silent ?? "") || "preserve",
    };
}

const fold = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The filter controls. Built once and moved into whichever Notifications card
 * is showing, so typing in a field survives device-list refreshes.
 */
function filtersBlock(): { element: HTMLElement; load: () => void } {
    let filters: Filters = readFilters(undefined);
    let saving: Promise<void> = Promise.resolve();

    const silent = select(
        "Silent notifications",
        SILENT_OPTIONS,
        "preserve",
        (value) => save({ ...filters, Silent: value }),
    );
    const categories = h("div.q-chip-row", {
        role: "group",
        "aria-label": "Muted categories",
    });
    const muted = tagEditor("App name, e.g. Instagram", (list) =>
        save({ ...filters, MutedApps: list }),
    );
    const only = tagEditor("App name, e.g. WhatsApp", (list) =>
        save({ ...filters, OnlyApps: list }),
    );
    const status = h("div.q-dim.q-filter-status", {});

    function render(): void {
        silent.value = filters.Silent;
        categories.replaceChildren(
            ...CATEGORIES.map((c) => {
                const on = filters.MutedCategories.some((m) =>
                    fold(m, c.value),
                );
                return h(
                    "button.q-filter-chip",
                    {
                        class: on ? "on" : "",
                        "aria-pressed": String(on),
                        title: on
                            ? `Show ${c.label.toLowerCase()} again`
                            : `Hide ${c.label.toLowerCase()}`,
                        onclick: () =>
                            save({
                                ...filters,
                                MutedCategories: on
                                    ? filters.MutedCategories.filter(
                                          (m) => !fold(m, c.value),
                                      )
                                    : [...filters.MutedCategories, c.value],
                            }),
                    },
                    on ? icon("close", 14) : null,
                    c.label,
                );
            }),
        );
        muted.set(filters.MutedApps);
        only.set(filters.OnlyApps);
        status.textContent = filters.OnlyApps.length
            ? `Only ${filters.OnlyApps.join(", ")} will show on this computer.`
            : "";
    }

    function save(next: Filters): void {
        // One write at a time, each from the state the last one left.
        saving = saving.then(async () => {
            try {
                const reply = await request("notif-filters-set", {
                    filters: next,
                });
                filters = readFilters(reply.filters ?? next);
            } catch (error) {
                toast(sentence(errorText(error)));
            }
            render();
        });
    }

    function load(): void {
        request("notif-filters-get")
            .then((reply) => {
                filters = readFilters(reply.filters);
                render();
            })
            .catch(() => undefined);
    }

    render();
    const element = h(
        "div.q-filters",
        {},
        h("div.q-divider", {}),
        h(
            "div.q-subsection",
            {},
            h("h3.q-section-title", {}, "FILTERS"),
            h("span.q-dim", {}, "Apply to every phone"),
        ),
        settingRow(
            "Silent notifications",
            "Ones your phone marks as silent",
            silent,
        ),
        h(
            "div.q-setting-block",
            {},
            settingRow(
                "Hide categories",
                "Selected kinds of notification won't show here",
                null,
            ),
            categories,
        ),
        h(
            "div.q-setting-block",
            {},
            settingRow(
                "Muted apps",
                "Never show notifications from these apps",
                null,
            ),
            muted.element,
        ),
        h(
            "div.q-setting-block",
            {},
            settingRow(
                "Only these apps",
                "When set, every other app is hidden",
                null,
            ),
            only.element,
            status,
        ),
    );
    return { element, load };
}

/** A list of removable names with a field to add more. */
function tagEditor(
    placeholder: string,
    onChange: (list: string[]) => void,
): { element: HTMLElement; set: (list: string[]) => void } {
    let items: string[] = [];
    const tags = h("div.q-chip-row", {});
    const input = h("input.q-field", {
        type: "text",
        placeholder,
        spellcheck: "false",
    });
    const add = textButton("Add", () => commit());

    function commit(): void {
        const value = input.value.trim();
        if (!value) return;
        input.value = "";
        if (items.some((item) => fold(item, value))) return;
        onChange([...items, value]);
    }

    input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") commit();
    });

    function set(list: string[]): void {
        items = list;
        tags.hidden = list.length === 0;
        tags.replaceChildren(
            ...list.map((item) =>
                h(
                    "span.q-tag",
                    {},
                    item,
                    h(
                        "button.q-tag-remove",
                        {
                            title: `Remove ${item}`,
                            "aria-label": `Remove ${item}`,
                            onclick: () =>
                                onChange(items.filter((i) => i !== item)),
                        },
                        icon("close", 12),
                    ),
                ),
            ),
        );
    }

    return {
        element: h(
            "div.q-tag-editor",
            {},
            tags,
            h("div.q-inline", {}, input, add),
        ),
        set,
    };
}

/* ---- Per-phone sections -------------------------------------------------- */

function phoneSections(
    device: Reply,
    settings: Reply | undefined,
    connected: boolean,
    filters: HTMLElement,
): HTMLElement[] {
    const id: string = device.peer_device_id;
    const name: string =
        typeof device.peer_device_name === "string"
            ? device.peer_device_name
            : "Unnamed device";

    /** Runs a per-phone command; true if the daemon accepted it. */
    async function send(command: string, success: string): Promise<boolean> {
        let ok = true;
        try {
            await request(command, { peer_device_id: id });
            toast(success);
        } catch (error) {
            toast(sentence(errorText(error)));
            ok = false;
        }
        void refreshDevices();
        return ok;
    }

    const needsConnection = (button: HTMLButtonElement) => {
        button.disabled = !connected;
        if (!connected) button.title = "Connect the phone first";
        return button;
    };

    const actionButton = (
        label: string,
        kind: IconKind,
        command: string,
        success: string,
    ) =>
        needsConnection(
            h(
                "button.q-button",
                { onclick: () => void send(command, success) },
                icon(kind, 16),
                h("span", {}, label),
            ),
        );

    const connection = sectionCard(
        "connection",
        connected ? `${name} is connected` : `${name} is offline`,
        settingRow(
            "Connect automatically",
            "Reconnect whenever this phone is on the same network",
            settingToggle(
                "Connect automatically",
                flag(settings, "auto_connect", true),
                ["autoconnect-on", "autoconnect-off"],
                ["Will connect automatically", "Won't connect automatically"],
                send,
            ),
        ),
    );
    connection
        .querySelector(".q-settings-head")!
        .append(chip(connected ? "Connected" : "Offline", connected));

    const sync = select(
        "Notification sync direction",
        SYNC_OPTIONS,
        typeof settings?.notification_sync === "string"
            ? settings.notification_sync
            : "toHost",
        (value) => {
            const option = SYNC_OPTIONS.find((o) => o.value === value);
            if (option) void send(option.command, "Notification sync updated");
        },
    );
    const notifications = sectionCard(
        "notifications",
        "Mirror notifications between this phone and computer",
        settingRow("Sync direction", "Which way notifications travel", sync),
        filters,
    );

    const clipboard = sectionCard(
        "clipboard",
        "Share copied text and links",
        settingRow(
            "Sync automatically",
            "Copy on one device, paste on the other",
            settingToggle(
                "Sync clipboard automatically",
                flag(settings, "clipboard_sync", false),
                ["clipboard-sync-on", "clipboard-sync-off"],
                ["Clipboard sync is on", "Clipboard sync is off"],
                send,
            ),
        ),
        settingRow(
            "Send clipboard now",
            "Push what's copied on this computer to the phone",
            actionButton(
                "Send",
                "clipboard",
                "clipboard-push",
                "Clipboard sent to your phone",
            ),
        ),
    );

    const input = sectionCard(
        "input",
        "Use the phone as a touchpad and keyboard",
        settingRow(
            "Allow remote input",
            "Let this phone move the pointer and type",
            settingToggle(
                "Allow remote input",
                flag(settings, "input_enabled", false),
                ["input-enable", "input-disable"],
                ["Your phone can control this computer", "Remote input is off"],
                send,
            ),
        ),
        settingRow(
            "Allow on every connection",
            "Turn remote input on whenever this phone connects",
            settingToggle(
                "Allow remote input on every connection",
                flag(settings, "input_auto", false),
                ["input-auto-on", "input-auto-off"],
                [
                    "Remote input will turn on whenever this phone connects",
                    "Remote input will need turning on each time",
                ],
                send,
            ),
        ),
    );

    const ssh = sectionCard(
        "ssh",
        "Open a terminal on this computer from the phone",
        settingRow(
            "Allow SSH",
            "Runs through Quava's encrypted link; no SSH server or open port needed",
            settingToggle(
                "Allow SSH",
                flag(settings, "ssh_allowed", false),
                ["ssh-enable", "ssh-disable"],
                [
                    "This phone can open a terminal here",
                    "SSH is off for this phone",
                ],
                send,
            ),
        ),
    );

    const find = sectionCard(
        "find",
        "Locate the phone when it's nearby",
        settingRow(
            "Ping",
            "Show a notification on the phone",
            actionButton("Ping", "ping", "ping", "Ping sent"),
        ),
        settingRow(
            "Ring",
            "Play a loud sound, even on silent",
            actionButton(
                "Ring",
                "bell",
                "ring",
                "Your phone should be ringing",
            ),
        ),
    );

    const unpair = textButton(
        "Unpair",
        async () => {
            const confirmed = await confirmDialog({
                title: `Unpair ${name}?`,
                detail: "This computer and the phone will both forget each other. You'll need to pair again to reconnect.",
                confirm: "Unpair",
                danger: true,
            });
            if (confirmed) void send("unpair", "Device unpaired");
        },
        "danger",
    );
    const paired =
        typeof device.paired_at === "string" &&
        !Number.isNaN(Date.parse(device.paired_at))
            ? `Paired ${new Date(device.paired_at).toLocaleDateString(undefined, { dateStyle: "medium" })}`
            : "Paired";
    const deviceCard = sectionCard(
        "device",
        `${name} · ${paired}`,
        settingRow("Unpair", "Forget this phone on both devices", unpair),
    );

    return [connection, notifications, clipboard, input, ssh, find, deviceCard];
}

/* ---- Page ---------------------------------------------------------------- */

export function settingsPage(): Page {
    const filters = filtersBlock();
    const phonePicker = h("select.q-select", {
        "aria-label": "Phone",
        hidden: true,
    });

    const sections = h("div.q-stack", {});
    let selected: string | null = null;
    let snapshot = "";
    let lastReply: Reply | null = null;

    phonePicker.addEventListener("change", () => {
        selected = phonePicker.value;
        snapshot = "";
        render(lastReply);
    });

    function render(reply: Reply | null): void {
        lastReply = reply;
        const devices: Reply[] = Array.isArray(reply?.devices)
            ? reply!.devices.filter(
                  (d: Reply) => typeof d?.peer_device_id === "string",
              )
            : [];

        if (devices.length === 0) {
            selected = null;
            phonePicker.hidden = true;
            const key = reply === null ? "none:daemon" : "none:paired";
            if (snapshot !== key) {
                snapshot = key;
                sections.replaceChildren(
                    emptyState(
                        "settings",
                        "No paired devices",
                        reply === null
                            ? "The Quava daemon isn't running."
                            : "Pair a phone from the Devices page first.",
                    ),
                );
            }
            return;
        }

        if (!selected || !devices.some((d) => d.peer_device_id === selected)) {
            selected = devices[0].peer_device_id;
        }

        // A picker only when there is more than one phone to choose from.
        const pickerKey = JSON.stringify(
            devices.map((d) => [d.peer_device_id, d.peer_device_name]),
        );
        if (phonePicker.dataset.key !== pickerKey) {
            phonePicker.dataset.key = pickerKey;
            phonePicker.replaceChildren(
                ...devices.map((d) =>
                    h(
                        "option",
                        { value: d.peer_device_id },
                        d.peer_device_name || "Unnamed device",
                    ),
                ),
            );
        }
        phonePicker.value = selected!;
        phonePicker.hidden = devices.length < 2;

        const device = devices.find((d) => d.peer_device_id === selected)!;
        const settings: Reply | undefined = reply?.device_settings?.[selected!];
        const connected = connectedIds(reply).has(selected!);

        // Battery and signal change every few seconds and are left out, so an
        // open dropdown isn't rebuilt (and closed) under the pointer.
        const next = JSON.stringify([
            selected,
            connected,
            device,
            settings ?? null,
        ]);
        if (next === snapshot) return;
        snapshot = next;
        sections.replaceChildren(
            ...phoneSections(device, settings, connected, filters.element),
        );
    }

    subscribeDevices(render);

    return {
        root: h(
            "section.q-page",
            {},
            pageHeader(
                "Settings",
                "Choose what each phone can do on this computer.",
                phonePicker,
            ),
            sections,
        ),
        shown: () => filters.load(),
    };
}
