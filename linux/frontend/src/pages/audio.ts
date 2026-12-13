// Audio outputs: choose this computer's output device, its volume and mute.
// Shown inside the Media page, behind its "Audio" button.

import { request, type Reply } from "../store";
import { icon } from "../icons";
import {
    emptyState,
    errorText,
    h,
    iconButton,
    pageHeader,
    renderIfChanged,
    toast,
} from "../ui";
import { paintRange } from "./media";
import type { Page } from "./page";

/** Polls are ignored this long after the user drags a slider, so the row isn't rebuilt under them. */
const HOLD_AFTER_DRAG_MS = 2500;

/** onBack returns to the player. */
export function audioPage(onBack: () => void): Page {
    const list = h("div.q-stack.q-stack-tight", {});
    let pollTimer: number | undefined;
    let holdUntil = 0;
    let volumeTimer: number | undefined;

    async function act(
        command: string,
        fields: Record<string, unknown>,
    ): Promise<void> {
        try {
            await request(command, fields);
        } catch (error) {
            toast(errorText(error));
        }
        holdUntil = 0;
        pollNow(true);
    }

    function deviceRow(device: Reply): HTMLElement {
        const name = typeof device.name === "string" ? device.name : "";
        const description =
            typeof device.description === "string" && device.description
                ? device.description
                : name;
        const isDefault = device.is_default === true;
        const muted = device.muted === true;
        const level = typeof device.volume === "number" ? device.volume : 0;

        const percent = h(
            "span.q-time.q-percent",
            {},
            `${Math.round(level * 100)}%`,
        );
        const slider = h("input.q-range", {
            type: "range",
            min: "0",
            max: "1",
            step: "0.01",
            "aria-label": `${description} volume`,
        });
        slider.value = String(level);
        paintRange(slider);

        slider.addEventListener("input", () => {
            const value = Math.min(1, Math.max(0, Number(slider.value)));
            holdUntil = performance.now() + HOLD_AFTER_DRAG_MS;
            percent.textContent = `${Math.round(value * 100)}%`;
            window.clearTimeout(volumeTimer);
            volumeTimer = window.setTimeout(
                () => void act("audio-volume", { device: name, volume: value }),
                150,
            );
        });

        const mute = iconButton(
            muted ? "speaker-muted" : "speaker",
            muted ? "Unmute" : "Mute",
            () => void act("audio-mute", { device: name, enabled: !muted }),
            muted ? "active" : "",
        );

        const row = h(
            "div.q-row.q-audio",
            {
                class: isDefault ? "default" : "",
                role: "radio",
                "aria-checked": String(isDefault),
                tabindex: "0",
            },
            h(
                "div.q-audio-top",
                {},
                h("span.q-radio", {}),
                h(
                    "div.q-grow",
                    {},
                    h("div.q-title.q-ellipsis", {}, description),
                    h(
                        "div.q-dim",
                        {},
                        isDefault
                            ? "Default output"
                            : "Click to use this output",
                    ),
                ),
                mute,
            ),
            h("div.q-audio-slider", {}, slider, percent),
        );

        const makeDefault = (event: Event) => {
            // The mute button and slider inside the row are their own controls.
            if ((event.target as Element).closest("button, input") || isDefault)
                return;
            void act("audio-default", { device: name });
        };
        row.addEventListener("click", makeDefault);
        row.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") makeDefault(event);
        });
        return row;
    }

    function pollNow(force = false): void {
        request("audio-list")
            .then((reply) => {
                if (!force && performance.now() < holdUntil) return;
                const devices: Reply[] = Array.isArray(reply.audio_devices)
                    ? reply.audio_devices.filter(Boolean)
                    : [];
                if (!Array.isArray(reply.audio_devices))
                    throw new Error(
                        "Check that PipeWire or PulseAudio is running.",
                    );
                renderIfChanged(list, JSON.stringify(devices), () => {
                    // Default output first, then the rest in the order the host reports.
                    const sorted = [
                        ...devices.filter((d) => d.is_default === true),
                        ...devices.filter((d) => d.is_default !== true),
                    ];
                    return sorted.length
                        ? sorted.map(deviceRow)
                        : [
                              emptyState(
                                  "speaker",
                                  "No audio outputs found",
                                  "Check that PipeWire or PulseAudio is running.",
                              ),
                          ];
                });
            })
            .catch((error) => {
                if (!force && performance.now() < holdUntil) return;
                renderIfChanged(list, `none:${errorText(error)}`, () => [
                    emptyState(
                        "speaker",
                        "No audio outputs found",
                        errorText(error),
                    ),
                ]);
            });
    }

    const back = h(
        "button.q-button",
        { onclick: onBack },
        icon("music", 18),
        h("span", {}, "Back to player"),
    );
    const root = h(
        "section.q-page",
        {},
        pageHeader("Audio", "Choose where this computer plays sound.", back),
        list,
    );

    return {
        root,
        shown: () => {
            pollNow();
            if (pollTimer === undefined)
                pollTimer = window.setInterval(pollNow, 2000);
        },
        hidden: () => {
            window.clearInterval(pollTimer);
            pollTimer = undefined;
        },
    };
}
