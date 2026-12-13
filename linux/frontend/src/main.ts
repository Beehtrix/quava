import "./style.css";

import { Events, Window } from "@wailsio/runtime";
import { ThemeService } from "../bindings/quava-gui";
import { icon, type IconKind } from "./icons";
import { devicesPage } from "./pages/devices";
import { mediaPage, paintRange } from "./pages/media";
import type { Page } from "./pages/page";
import { settingsPage } from "./pages/settings";
import {
    connectedIds,
    refreshDevicesInteractive,
    startDevicePolling,
    subscribeDevices,
} from "./store";
import { smoothWheel } from "./smooth-scroll";
import { h } from "./ui";

/* ---- Theme: follow the desktop's light/dark setting ---------------------- */

function applyScheme(scheme: string): void {
    // "" means the desktop states no preference; the stylesheet then falls
    // back to prefers-color-scheme.
    if (scheme === "dark" || scheme === "light")
        document.documentElement.dataset.theme = scheme;
    else delete document.documentElement.dataset.theme;
}

ThemeService.ColorScheme()
    .then(applyScheme)
    .catch(() => undefined);
Events.On("theme-changed", (event) => applyScheme(String(event.data ?? "")));

/* ---- Shell ------------------------------------------------------------------- */

const NAV: Array<{
    id: string;
    title: string;
    icon: IconKind;
    create: () => Page;
}> = [
    { id: "devices", title: "Devices", icon: "phone", create: devicesPage },
    { id: "media", title: "Media", icon: "music", create: mediaPage },
    {
        id: "settings",
        title: "Settings",
        icon: "settings",
        create: settingsPage,
    },
];

const content = document.getElementById("content")!;
const nav = document.getElementById("nav")!;
const pages = new Map<string, Page>();
const navButtons = new Map<string, HTMLButtonElement>();
let current: string | null = null;

for (const item of NAV) {
    const page = item.create();
    page.root.hidden = true;
    pages.set(item.id, page);
    content.append(page.root);

    const button = h(
        "button.q-nav",
        { role: "tab", onclick: () => show(item.id) },
        icon(item.icon, 20),
        h("span", {}, item.title),
    );
    navButtons.set(item.id, button);
    nav.append(button);
}

function show(id: string): void {
    if (id === current) return;
    if (current) {
        const previous = pages.get(current)!;
        previous.root.hidden = true;
        previous.hidden?.();
        navButtons.get(current)!.setAttribute("aria-selected", "false");
    }
    current = id;
    const page = pages.get(id)!;
    page.root.hidden = false;
    navButtons.get(id)!.setAttribute("aria-selected", "true");
    document.getElementById("scroller")!.scrollTop = 0;
    page.shown?.();
}

const refresh = document.getElementById("refresh")!;
refresh.append(icon("refresh", 20));
refresh.addEventListener("click", () => void refreshDevicesInteractive());

// The window is frameless, so the title bar carries its own controls.
const minimise = document.getElementById("minimise")!;
minimise.append(icon("minimise", 18));
minimise.addEventListener("click", () => void Window.Minimise());

const close = document.getElementById("close")!;
close.append(icon("close", 18));
close.addEventListener("click", () => void Window.Close());

/* ---- Daemon status pill ------------------------------------------------------ */

const dot = document.getElementById("daemon-dot")!;
const label = document.getElementById("daemon-label")!;

subscribeDevices((reply) => {
    const connected = connectedIds(reply).size;
    dot.classList.toggle("bad", reply === null);
    dot.classList.toggle("ok", reply !== null && connected > 0);
    label.textContent =
        reply === null
            ? "Daemon offline"
            : connected === 0
              ? "Nothing connected"
              : `${connected} connected`;
});

/* ---- Sliders paint their filled part ------------------------------------------ */

document.addEventListener("input", (event) => {
    const target = event.target as HTMLElement;
    if (
        target instanceof HTMLInputElement &&
        target.classList.contains("q-range")
    )
        paintRange(target);
});

startDevicePolling();
show("devices");

smoothWheel(document.getElementById("scroller")!);
