// Media: control what's playing on this computer (MPRIS, through the daemon).

import { DaemonService } from "../../bindings/quava-gui";
import { icon } from "../icons";
import { request, type Reply } from "../store";
import {
    emptyState,
    errorText,
    formatTime,
    h,
    iconButton,
    pageHeader,
    toast,
} from "../ui";
import { audioPage } from "./audio";
import type { Page } from "./page";

/** Stop trusting a pending seek/volume if its reply never arrives (e.g. the daemon went away). */
const PENDING_SAFETY_MS = 8000;
/** Dragging fires continuously; only send once the pointer settles. */
const SETTLE_MS = 140;

export function mediaPage(): Page {
    let busName: string | null = null;
    let loopStatus = "None";
    let shuffleOn = false;
    let artUrl: string | null = null;
    let pollTimer: number | undefined;
    let polls = 0;
    // Bumped whenever a seek/volume command completes. A poll that was already
    // in flight would carry the state from before it, so its reply is dropped.
    let commandSeq = 0;

    const seek = {
        pending: false,
        since: 0,
        timer: undefined as number | undefined,
    };
    const volume = {
        pending: false,
        since: 0,
        timer: undefined as number | undefined,
    };

    /* ---- Elements ---- */

    const playerIcon = h("img.q-player-icon", { alt: "", hidden: true });
    const playerLabel = h("span", {}, "No player");
    const playerMenu = h("div.q-menu", { role: "menu", hidden: true });
    const playerButton = h(
        "button.q-button.q-picker",
        { "aria-haspopup": "menu", onclick: () => toggleMenu() },
        playerIcon,
        playerLabel,
        icon("chevron", 16),
    );
    const picker = h("div.q-picker-wrap", {}, playerButton, playerMenu);

    const artImage = h("img", { alt: "", hidden: true });
    const artPlaceholder = icon("music", 68);
    const art = h("div.q-art", {}, artImage, artPlaceholder);
    const title = h("div.q-track-title.q-ellipsis", {});
    const subtitle = h("div.q-body.q-ellipsis.q-center", {});

    const seekBar = h("input.q-range", {
        type: "range",
        min: "0",
        max: "1",
        step: "1",
        value: "0",
        "aria-label": "Position",
    });
    const timeNow = h("span.q-time", {}, "0:00");
    const timeTotal = h("span.q-time", {}, "0:00");

    const shuffleButton = iconButton(
        "shuffle",
        "Shuffle",
        () => void send("media-shuffle", { enabled: !shuffleOn }),
    );
    const previousButton = iconButton(
        "prev",
        "Previous",
        () => void send("media-previous"),
    );
    const playIcon = h("span.q-play-icon", {}, icon("play", 28));
    const playButton = h(
        "button.q-play",
        {
            title: "Play / pause",
            "aria-label": "Play / pause",
            onclick: () => void send("media-play-pause"),
        },
        playIcon,
    );
    const nextButton = iconButton(
        "next",
        "Next",
        () => void send("media-next"),
    );
    const repeatButton = iconButton("repeat", "Repeat", () => {
        // Same cycle as the Android client: none -> track -> playlist.
        const next =
            loopStatus === "Track"
                ? "Playlist"
                : loopStatus === "Playlist"
                  ? "None"
                  : "Track";
        void send("media-loop", { loop_status: next });
    });

    const volumeBar = h("input.q-range", {
        type: "range",
        min: "0",
        max: "1",
        step: "0.01",
        value: "0",
        "aria-label": "Volume",
    });

    const player = h(
        "div.q-player",
        {},
        art,
        title,
        subtitle,
        h("div.q-seek", {}, seekBar, h("div.q-times", {}, timeNow, timeTotal)),
        h(
            "div.q-controls",
            {},
            shuffleButton,
            previousButton,
            playButton,
            nextButton,
            repeatButton,
        ),
        h("div.q-volume", {}, icon("speaker", 20), volumeBar),
    );
    const empty = emptyState(
        "music",
        "Nothing is playing",
        "Start a song or video on this computer and it will show up here.",
    );
    const body = h("div", {}, empty);

    /* ---- Commands ---- */

    async function send(
        command: string,
        fields: Record<string, unknown> = {},
        after?: () => void,
    ): Promise<void> {
        try {
            await request(
                command,
                busName ? { ...fields, bus_name: busName } : fields,
            );
        } catch (error) {
            toast(errorText(error));
        }
        after?.();
        pollNow();
    }

    seekBar.addEventListener("input", () => {
        seek.pending = true;
        seek.since = performance.now();
        timeNow.textContent = formatTime(Number(seekBar.value) * 1000);
        window.clearTimeout(seek.timer);
        seek.timer = window.setTimeout(() => {
            seek.timer = undefined;
            void send(
                "media-seek-to",
                { position_ms: Math.round(Number(seekBar.value)) },
                () => settle(seek),
            );
        }, SETTLE_MS);
    });

    volumeBar.addEventListener("input", () => {
        volume.pending = true;
        volume.since = performance.now();
        window.clearTimeout(volume.timer);
        volume.timer = window.setTimeout(() => {
            volume.timer = undefined;
            void send("media-volume", { volume: Number(volumeBar.value) }, () =>
                settle(volume),
            );
        }, SETTLE_MS);
    });

    /** A command finished; unless the user has already moved the slider again, trust polls again. */
    function settle(state: {
        pending: boolean;
        timer: number | undefined;
    }): void {
        if (state.timer === undefined) {
            state.pending = false;
            commandSeq++;
        }
    }

    /* ---- Artwork ---- */

    function showArt(src: string | null): void {
        artImage.hidden = src === null;
        artPlaceholder.style.display = src === null ? "" : "none";
        if (src !== null) artImage.src = src;
    }

    function loadArt(url: string | null): void {
        if (url === artUrl) return;
        artUrl = url;
        showArt(null);
        if (!url) return;

        DaemonService.Artwork(url)
            .then((dataUrl) => {
                // Ignore a slow load if the track has changed meanwhile.
                if (url === artUrl) showArt(dataUrl);
            })
            .catch(() => undefined);
    }

    /* ---- State ---- */

    function applyPlayer(p: Reply): void {
        const metadata: Reply =
            p.metadata && typeof p.metadata === "object" ? p.metadata : {};

        busName = typeof p.bus_name === "string" ? p.bus_name : null;

        setPlayerIcon(typeof p.icon === "string" ? p.icon : null);
        playerLabel.textContent = p.identity || "Media player";
        title.textContent = metadata.title || "Unknown title";

        const parts: string[] = [];
        if (Array.isArray(metadata.artists)) {
            const artists = metadata.artists
                .filter((a: unknown) => typeof a === "string" && a)
                .join(", ");
            if (artists) parts.push(artists);
        }
        if (typeof metadata.album === "string" && metadata.album)
            parts.push(metadata.album);
        subtitle.textContent = parts.length
            ? parts.join("  ·  ")
            : "Unknown artist";

        loadArt(
            typeof metadata.artwork_url === "string"
                ? metadata.artwork_url
                : null,
        );

        const playing = p.playback_status === "Playing";
        playIcon.replaceChildren(icon(playing ? "pause" : "play", 28));

        previousButton.disabled = p.can_go_previous !== true;
        nextButton.disabled = p.can_go_next !== true;

        shuffleOn = p.shuffle === true;
        shuffleButton.classList.toggle("active", shuffleOn);

        loopStatus = typeof p.loop_status === "string" ? p.loop_status : "None";
        repeatButton.replaceChildren(
            icon(loopStatus === "Track" ? "repeat-one" : "repeat", 20),
        );
        repeatButton.classList.toggle("active", loopStatus !== "None");

        const now = performance.now();
        const duration =
            typeof metadata.duration === "number" ? metadata.duration : 0;
        const position = typeof p.position === "number" ? p.position : 0;
        if (seek.pending && now - seek.since > PENDING_SAFETY_MS)
            seek.pending = false;
        if (volume.pending && now - volume.since > PENDING_SAFETY_MS)
            volume.pending = false;

        seekBar.disabled = !(p.can_seek === true && duration > 0);
        seekBar.max = String(duration > 0 ? duration / 1000 : 1);
        if (!seek.pending) {
            seekBar.value = String(position / 1000);
            timeNow.textContent = formatTime(position);
        }
        timeTotal.textContent = formatTime(duration);
        paintRange(seekBar);

        if (!volume.pending && typeof p.volume === "number")
            volumeBar.value = String(p.volume);
        paintRange(volumeBar);

        if (body.firstChild !== player) body.replaceChildren(player);
    }

    function setPlayerIcon(base64Png: string | null): void {
        playerIcon.hidden = !base64Png;
        if (base64Png) {
            const src = `data:image/png;base64,${base64Png}`;
            if (playerIcon.getAttribute("src") !== src) playerIcon.src = src;
        }
    }

    function showNothing(): void {
        busName = null;
        playerLabel.textContent = "No player";
        setPlayerIcon(null);
        if (body.firstChild !== empty) body.replaceChildren(empty);
    }

    /* ---- Player menu ---- */

    function toggleMenu(open = playerMenu.hidden): void {
        playerMenu.hidden = !open;
        if (open) void loadPlayers();
    }

    document.addEventListener("click", (event) => {
        if (!playerMenu.hidden && !picker.contains(event.target as Node))
            toggleMenu(false);
    });

    function menuItem(
        label: string,
        detail: string | null,
        onChoose: () => void,
        selected: boolean,
        iconPng: string | null,
    ): HTMLElement {
        const slot = iconPng
            ? h("img.q-menu-icon", {
                  src: `data:image/png;base64,${iconPng}`,
                  alt: "",
              })
            : h("span.q-menu-icon", {}, icon("music", 18));
        return h(
            "button.q-menu-item",
            {
                role: "menuitem",
                onclick: () => {
                    toggleMenu(false);
                    onChoose();
                },
            },
            slot,
            h(
                "span.q-grow",
                {},
                h("span.q-menu-label", {}, label),
                detail ? h("span.q-dim", {}, detail) : null,
            ),
            selected ? icon("check", 16) : null,
        );
    }

    async function loadPlayers(): Promise<void> {
        const items = [
            menuItem(
                "Automatic",
                "Follow whatever is playing",
                () => void choose(null),
                false,
                null,
            ),
        ];
        try {
            const reply = await request("media-list");
            const players: Reply[] = Array.isArray(reply.players)
                ? reply.players.filter(Boolean)
                : [];
            for (const p of players) {
                const bus = typeof p.bus_name === "string" ? p.bus_name : null;
                items.push(
                    menuItem(
                        p.identity || "Player",
                        p.playback_status || null,
                        () => void choose(bus),
                        p.is_active === true,
                        typeof p.icon === "string" ? p.icon : null,
                    ),
                );
            }
        } catch {
            // Still offer "Automatic".
        }
        playerMenu.replaceChildren(...items);
    }

    async function choose(bus: string | null): Promise<void> {
        try {
            await (bus
                ? request("media-set-active", { bus_name: bus })
                : request("media-auto"));
        } catch (error) {
            toast(errorText(error));
        }
        pollNow();
    }

    /* ---- Polling ---- */

    function pollNow(): void {
        const seq = commandSeq;
        request("media-active")
            .then((reply) => {
                if (seq !== commandSeq) return;
                if (reply.player && typeof reply.player === "object")
                    applyPlayer(reply.player);
                else showNothing();
            })
            .catch(() => {
                if (seq === commandSeq) showNothing();
            });
        // The open menu keeps its list fresh too (players come and go).
        if (polls++ % 4 === 0 && !playerMenu.hidden) void loadPlayers();
    }

    /* ---- Player / audio outputs views ---- */

    const audio = audioPage(() => showAudio(false));
    const audioButton = h(
        "button.q-button",
        { title: "Audio outputs", onclick: () => showAudio(true) },
        icon("speaker", 18),
        h("span", {}, "Audio"),
    );
    const playerView = h(
        "section.q-page",
        {},
        pageHeader(
            "Media",
            "Control what's playing on this computer.",
            h("div.q-header-actions", {}, audioButton, picker),
        ),
        body,
    );
    audio.root.hidden = true;
    let visible = false;

    function startPlayer(): void {
        polls = 0;
        pollNow();
        if (pollTimer === undefined)
            pollTimer = window.setInterval(pollNow, 1000);
    }

    function stopPlayer(): void {
        window.clearInterval(pollTimer);
        pollTimer = undefined;
        toggleMenu(false);
    }

    function showAudio(open: boolean): void {
        playerView.hidden = open;
        audio.root.hidden = !open;
        if (!visible) return;
        if (open) {
            stopPlayer();
            audio.shown?.();
        } else {
            audio.hidden?.();
            startPlayer();
        }
        document.getElementById("scroller")!.scrollTop = 0;
    }

    const root = h("div", {}, playerView, audio.root);

    return {
        root,
        shown: () => {
            visible = true;
            if (audio.root.hidden) startPlayer();
            else audio.shown?.();
        },
        hidden: () => {
            visible = false;
            stopPlayer();
            audio.hidden?.();
        },
    };
}

/** Fills the track up to the thumb; WebKit has no ::-moz-range-progress. */
export function paintRange(range: HTMLInputElement): void {
    const min = Number(range.min) || 0;
    const max = Number(range.max) || 1;
    const percent =
        max > min ? ((Number(range.value) - min) / (max - min)) * 100 : 0;
    range.style.setProperty(
        "--fill",
        `${Math.min(100, Math.max(0, percent))}%`,
    );
}
