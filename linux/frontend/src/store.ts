// Requests to quavad, and the paired-device list that several parts of the UI share.

import { DaemonService } from "../bindings/quava-gui";
import { busyBegin, busyEnd, errorText, toast } from "./ui";

export type Reply = Record<string, any>;

export function request(
    command: string,
    fields: Record<string, unknown> = {},
): Promise<Reply> {
    return DaemonService.Request({ command, ...fields }) as Promise<Reply>;
}

/* ---- Shared device list ---------------------------------------------------- */

/** Called with every device-list reply, or null while the daemon is unreachable. */
export type DevicesListener = (reply: Reply | null) => void;

const listeners: DevicesListener[] = [];
let last: Reply | null = null;
let known = false;
let pollTimer: number | undefined;
let inFlight = false;

export function subscribeDevices(listener: DevicesListener): void {
    listeners.push(listener);
    if (known) listener(last);
}

async function fetchDevices(): Promise<void> {
    // One poll at a time: a slow daemon must not pile up requests.
    if (inFlight) return;
    inFlight = true;
    let reply: Reply | null = null;
    try {
        reply = await request("devices");
    } catch {
        reply = null;
    } finally {
        inFlight = false;
    }
    last = reply;
    known = true;
    for (const listener of listeners) listener(reply);
}

/** Re-query the device list now (after pairing, connecting, ...). */
export function refreshDevices(): Promise<void> {
    return fetchDevices();
}

/** Same, but shows the busy sweep until the daemon answers (for the refresh button). */
export async function refreshDevicesInteractive(): Promise<void> {
    busyBegin();
    try {
        // Wait out a poll that is already running so this one really asks again.
        while (inFlight)
            await new Promise((resolve) => setTimeout(resolve, 50));
        await fetchDevices();
    } finally {
        busyEnd();
    }
}

/** Polls on every page: the sidebar's connection pill depends on it. */
export function startDevicePolling(): void {
    if (pollTimer !== undefined) return;
    void fetchDevices();
    pollTimer = window.setInterval(() => void fetchDevices(), 4000);
}

/** Sends a per-device command, toasts the result, then refreshes. */
export async function deviceAction(
    command: string,
    peerDeviceId: string,
    success: string,
): Promise<void> {
    try {
        await request(command, { peer_device_id: peerDeviceId });
        toast(success);
    } catch (error) {
        toast(errorText(error));
    }
    void refreshDevices();
    // Sessions come up asynchronously; look again once they have had time to.
    window.setTimeout(() => void refreshDevices(), 1500);
}

export function connectedIds(reply: Reply | null): Set<string> {
    const ids = Array.isArray(reply?.connected_device_ids)
        ? reply!.connected_device_ids
        : [];
    return new Set(
        ids.filter((id: unknown): id is string => typeof id === "string"),
    );
}
