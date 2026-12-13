// The app's icon set, drawn as inline SVG in currentColor so CSS controls
// the colour, like the hand-drawn cairo icons of the GTK app did.

export type IconKind =
    | "phone"
    | "music"
    | "speaker"
    | "speaker-muted"
    | "bell"
    | "play"
    | "pause"
    | "next"
    | "prev"
    | "shuffle"
    | "repeat"
    | "repeat-one"
    | "refresh"
    | "search"
    | "check"
    | "chevron"
    | "clipboard"
    | "ping"
    | "battery"
    | "bolt"
    | "wifi"
    | "signal"
    | "bluetooth"
    | "settings"
    | "link"
    | "keyboard"
    | "terminal"
    | "trash"
    | "minimise"
    | "close";

const STROKE =
    'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
const FILL = 'fill="currentColor"';

const SHAPES: Record<
    Exclude<IconKind, "battery" | "wifi" | "signal">,
    string
> = {
    phone: `<rect x="6.5" y="2.5" width="11" height="19" rx="2.5" ${STROKE}/><path d="M10.5 18.5h3" ${STROKE}/>`,
    music: `<path d="M9 17.5V5.5l11-2v12" ${STROKE}/><circle cx="6.5" cy="17.5" r="2.5" ${STROKE}/><circle cx="17.5" cy="15.5" r="2.5" ${STROKE}/>`,
    speaker: `<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" ${STROKE}/><path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10" ${STROKE}/>`,
    "speaker-muted": `<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" ${STROKE}/><path d="M16 9.5l5 5M21 9.5l-5 5" ${STROKE}/>`,
    bell: `<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z" ${STROKE}/><path d="M10 20.5a2 2 0 0 0 4 0" ${STROKE}/>`,
    play: `<path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.6-6.8a.8.8 0 0 0 0-1.4L9.2 4.5A.8.8 0 0 0 8 5.2z" ${FILL}/>`,
    pause: `<rect x="6.5" y="5" width="4" height="14" rx="1.2" ${FILL}/><rect x="13.5" y="5" width="4" height="14" rx="1.2" ${FILL}/>`,
    next: `<path d="M5.5 6.6v10.8a.8.8 0 0 0 1.2.7l8.2-5.4a.8.8 0 0 0 0-1.4L6.7 5.9a.8.8 0 0 0-1.2.7z" ${FILL}/><rect x="16.5" y="5.5" width="2.5" height="13" rx="1" ${FILL}/>`,
    prev: `<path d="M18.5 6.6v10.8a.8.8 0 0 1-1.2.7l-8.2-5.4a.8.8 0 0 1 0-1.4l8.2-5.4a.8.8 0 0 1 1.2.7z" ${FILL}/><rect x="5" y="5.5" width="2.5" height="13" rx="1" ${FILL}/>`,
    shuffle: `<path d="M3 7h3c2 0 3.2 1 4.3 2.6l2.4 4.8C13.8 16 15 17 17 17h4M3 17h3c1.2 0 2.1-.4 2.9-1.1M14.6 8.1c.8-.7 1.7-1.1 2.9-1.1H21M18.5 4.5 21 7l-2.5 2.5M18.5 14.5 21 17l-2.5 2.5" ${STROKE}/>`,
    repeat: `<path d="M4 11.5v-2A3.5 3.5 0 0 1 7.5 6H20M17 3l3 3-3 3M20 12.5v2a3.5 3.5 0 0 1-3.5 3.5H4M7 21l-3-3 3-3" ${STROKE}/>`,
    "repeat-one": `<path d="M4 11.5v-2A3.5 3.5 0 0 1 7.5 6H20M17 3l3 3-3 3M20 12.5v2a3.5 3.5 0 0 1-3.5 3.5H4M7 21l-3-3 3-3" ${STROKE}/><path d="M11 10.5l1.2-.8v4.8" ${STROKE}/>`,
    refresh: `<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4" ${STROKE}/>`,
    search: `<circle cx="11" cy="11" r="6.5" ${STROKE}/><path d="M16 16l4.5 4.5" ${STROKE}/>`,
    check: `<path d="M5 12.5l4.5 4.5L19 7.5" ${STROKE}/>`,
    chevron: `<path d="M6.5 9.5l5.5 5.5 5.5-5.5" ${STROKE}/>`,
    clipboard: `<rect x="5.5" y="4.5" width="13" height="16.5" rx="2" ${STROKE}/><rect x="9" y="2.5" width="6" height="4" rx="1.2" ${STROKE}/>`,
    ping: `<circle cx="12" cy="12" r="1.8" ${FILL}/><path d="M8.6 15.4a4.8 4.8 0 0 1 0-6.8M15.4 8.6a4.8 4.8 0 0 1 0 6.8M5.6 18.4a9 9 0 0 1 0-12.8M18.4 5.6a9 9 0 0 1 0 12.8" ${STROKE}/>`,
    bolt: `<path d="M13.2 2.5 5.8 13.2a.5.5 0 0 0 .4.8H11l-1 7.5 7.4-10.7a.5.5 0 0 0-.4-.8H12z" ${FILL}/>`,
    bluetooth: `<path d="M7 7.5l10 9-5 4.5V3l5 4.5-10 9" ${STROKE}/>`,
    settings: `<path d="M4 7h8M16.5 7H20M4 17h3M11.5 17H20" ${STROKE}/><circle cx="14" cy="7" r="2.3" ${STROKE}/><circle cx="9" cy="17" r="2.3" ${STROKE}/>`,
    link: `<path d="M10 14a4 4 0 0 0 5.7 0l3.3-3.3a4 4 0 0 0-5.7-5.7L12 6.3M14 10a4 4 0 0 0-5.7 0L5 13.3a4 4 0 0 0 5.7 5.7l1.3-1.3" ${STROKE}/>`,
    keyboard: `<rect x="2.5" y="6" width="19" height="12" rx="2.5" ${STROKE}/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14.5h8" ${STROKE}/>`,
    terminal: `<rect x="2.5" y="4.5" width="19" height="15" rx="2.5" ${STROKE}/><path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5" ${STROKE}/>`,
    trash: `<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5" ${STROKE}/>`,
    minimise: `<path d="M6.5 12h11" ${STROKE}/>`,
    close: `<path d="M7 7l10 10M17 7 7 17" ${STROKE}/>`,
};

/** Fill fraction shapes. level: battery 0..100, wifi and signal 0..4, -1 = unknown. */
function levelShape(
    kind: "battery" | "wifi" | "signal",
    level: number,
): string {
    const unknown = level < 0;
    const dim = (on: boolean) => (on || unknown ? "" : ' opacity="0.3"');

    if (kind === "battery") {
        const width = unknown
            ? 0
            : Math.max(1, (13 * Math.min(level, 100)) / 100);
        return (
            `<rect x="2.5" y="7" width="17" height="10" rx="2.5" ${STROKE}/>` +
            `<rect x="20.3" y="10" width="1.8" height="4" rx="0.9" ${FILL}/>` +
            (width > 0
                ? `<rect x="4.5" y="9" width="${width.toFixed(2)}" height="6" rx="1.2" ${FILL}/>`
                : "")
        );
    }

    if (kind === "wifi") {
        const lit = Math.max(level, 1); // even "very weak" has the dot
        return (
            `<circle cx="12" cy="18.5" r="1.4" ${FILL}${dim(lit >= 1)}/>` +
            `<path d="M9 15.3a4.2 4.2 0 0 1 6 0" ${STROKE}${dim(lit >= 2)}/>` +
            `<path d="M6.2 12.4a8.2 8.2 0 0 1 11.6 0" ${STROKE}${dim(lit >= 3)}/>` +
            `<path d="M3.4 9.5a12.2 12.2 0 0 1 17.2 0" ${STROKE}${dim(lit >= 4)}/>`
        );
    }

    const heights = [4, 7.5, 11, 14.5];
    return heights
        .map(
            (h, i) =>
                `<rect x="${4 + i * 4.5}" y="${19 - h}" width="3" height="${h}" rx="1" ${FILL}${dim(i < level)}/>`,
        )
        .join("");
}

export function iconSvg(kind: IconKind, size = 20, level = -1): string {
    const body =
        kind === "battery" || kind === "wifi" || kind === "signal"
            ? levelShape(kind, level)
            : SHAPES[kind];
    return `<svg class="q-icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

export function icon(kind: IconKind, size = 20, level = -1): SVGElement {
    const template = document.createElement("template");
    template.innerHTML = iconSvg(kind, size, level);
    return template.content.firstElementChild as SVGElement;
}
