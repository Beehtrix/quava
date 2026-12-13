// Small DOM helpers and the app-wide widgets (toast, busy bar, dialogs).

import { icon, type IconKind } from "./icons";

type Child = Node | string | null | undefined | false;
type Attrs = Record<
    string,
    string | number | boolean | EventListener | undefined | null
>;

/** Creates an element: h("div.q-card.connected", {title: "x"}, child, ...). */
export function h<K extends keyof HTMLElementTagNameMap>(
    spec: K | `${K}.${string}`,
    attrs: Attrs = {},
    ...children: Child[]
): HTMLElementTagNameMap[K] {
    const [tag, ...classes] = spec.split(".");
    const element = document.createElement(tag as K);
    if (classes.length) element.className = classes.join(" ");

    for (const [name, value] of Object.entries(attrs)) {
        if (value === undefined || value === null || value === false) continue;
        if (name.startsWith("on") && typeof value === "function") {
            element.addEventListener(name.slice(2), value as EventListener);
        } else if (name === "class") {
            element.classList.add(...String(value).split(" ").filter(Boolean));
        } else if (value === true) {
            element.setAttribute(name, "");
        } else {
            element.setAttribute(name, String(value));
        }
    }

    for (const child of children) {
        if (child === null || child === undefined || child === false) continue;
        element.append(child);
    }
    return element;
}

export function iconButton(
    kind: IconKind,
    tooltip: string,
    onClick: () => void,
    extraClass = "",
): HTMLButtonElement {
    return h(
        "button.q-icon-button",
        {
            title: tooltip,
            "aria-label": tooltip,
            class: extraClass,
            onclick: onClick,
        },
        icon(kind, 20),
    );
}

export function textButton(
    label: string,
    onClick: () => void,
    variant: "" | "primary" | "danger" = "",
): HTMLButtonElement {
    return h("button.q-button", { class: variant, onclick: onClick }, label);
}

export function pageHeader(
    title: string,
    subtitle: string,
    action?: Node,
): HTMLElement {
    return h(
        "header.q-page-header",
        {},
        h(
            "div",
            {},
            h("h1.q-page-title", {}, title),
            h("p.q-page-subtitle", {}, subtitle),
        ),
        action ?? null,
    );
}

export function emptyState(
    kind: IconKind,
    title: string,
    hint: string,
): HTMLElement {
    return h(
        "div.q-empty",
        {},
        icon(kind, 44),
        h("div.q-title", {}, title),
        h("div.q-dim", {}, hint),
    );
}

export function chip(label: string, on: boolean): HTMLElement {
    return h("span.q-chip", { class: on ? "on" : "" }, label);
}

export function toggle(
    checked: boolean,
    onChange: (checked: boolean) => void,
    label: string,
): HTMLLabelElement {
    const input = h("input", { type: "checkbox", "aria-label": label });
    input.checked = checked;
    input.addEventListener("change", () => onChange(input.checked));
    return h("label.q-switch", {}, input, h("span.q-switch-track", {}));
}

/** Errors arrive lowercase from every layer ("cannot reach quavad: ..."); show them as sentences. */
export function sentence(text: string): string {
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

export function errorText(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === "string") return error;
    return String(error);
}

export function formatTime(microseconds: number): string {
    const seconds = microseconds > 0 ? Math.floor(microseconds / 1_000_000) : 0;
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Like g_format_size: decimal units, one decimal place. */
export function formatSize(bytes: number): string {
    if (bytes < 1000) return `${bytes} bytes`;
    const units = ["kB", "MB", "GB", "TB", "PB"];
    let value = bytes;
    let unit = -1;
    while (value >= 1000 && unit < units.length - 1) {
        value /= 1000;
        unit++;
    }
    return `${value.toFixed(1)} ${units[unit]}`;
}

/** Replaces children only when the content key changed, so open menus and focus survive polling. */
export function renderIfChanged(
    container: HTMLElement & { _snapshot?: string },
    snapshot: string,
    render: () => Node[],
): void {
    if (container._snapshot === snapshot) return;
    container._snapshot = snapshot;
    container.replaceChildren(...render());
}

/* ---- Toast ---------------------------------------------------------------- */

let toastTimer: number | undefined;

export function toast(message: string): void {
    const element = document.getElementById("toast")!;
    element.textContent = sentence(message);
    element.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(
        () => element.classList.remove("visible"),
        4000,
    );
}

/* ---- Busy sweep under the title bar --------------------------------------- */

let busyCount = 0;
let busySince = 0;
let busyHide: number | undefined;
const MIN_VISIBLE_MS = 650; // quick answers would otherwise flash by unseen

export function busyBegin(): void {
    window.clearTimeout(busyHide);
    if (busyCount++ === 0) busySince = performance.now();
    document.getElementById("progress")!.classList.add("visible");
}

export function busyEnd(): void {
    if (busyCount === 0 || --busyCount > 0) return;
    const remaining = MIN_VISIBLE_MS - (performance.now() - busySince);
    busyHide = window.setTimeout(
        () => {
            if (busyCount === 0)
                document
                    .getElementById("progress")!
                    .classList.remove("visible");
        },
        Math.max(0, remaining),
    );
}

/* ---- Dialogs ---------------------------------------------------------------- */

/**
 * Shows a modal question. Resolves true for the confirm button, false for
 * cancel, Escape or a click outside.
 */
export function confirmDialog(options: {
    title: string;
    detail: string;
    confirm: string;
    danger?: boolean;
    code?: string;
}): Promise<boolean> {
    return new Promise((resolve) => {
        const finish = (answer: boolean) => {
            document.removeEventListener("keydown", onKey, true);
            overlay.remove();
            resolve(answer);
        };
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                finish(false);
            }
        };

        const confirmButton = textButton(
            options.confirm,
            () => finish(true),
            options.danger ? "danger" : "primary",
        );
        const cancelButton = textButton("Cancel", () => finish(false));
        const dialog = h(
            "div.q-dialog",
            { role: "alertdialog", "aria-modal": "true" },
            h("h2.q-dialog-title", {}, options.title),
            h("p.q-body", {}, options.detail),
            options.code ? h("div.q-code", {}, options.code) : null,
            h("div.q-dialog-buttons", {}, cancelButton, confirmButton),
        );
        const overlay = h(
            "div.q-overlay",
            {
                onclick: (event: Event) => {
                    if (event.target === overlay) finish(false);
                },
            },
            dialog,
        );

        document.addEventListener("keydown", onKey, true);
        document.body.append(overlay);
        // A destructive action defaults to Cancel; pairing defaults to Pair.
        (options.danger ? cancelButton : confirmButton).focus();
    });
}
