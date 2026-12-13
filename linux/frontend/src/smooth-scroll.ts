// Eased mouse-wheel scrolling. WebKitGTK moves a fixed step per wheel notch
// with a very short animation, which reads as jerky; this glides toward the
// target instead. Touchpads already send fine-grained deltas, so their
// events are left to the browser.

/** Pixels per wheel notch (before the page's CSS zoom). */
const STEP = 120;
/** Time constant of the glide: lower is snappier. */
const TAU_MS = 90;

export function smoothWheel(scroller: HTMLElement): void {
    let target = 0;
    let position = 0;
    let lastSet = 0;
    let frame = 0;
    let lastTime = 0;

    function stop(): void {
        cancelAnimationFrame(frame);
        frame = 0;
    }

    function step(now: number): void {
        // Something else moved the page (scrollbar drag, a page switch):
        // give up the glide rather than fight it.
        if (Math.abs(scroller.scrollTop - lastSet) > 2) return stop();

        const dt = Math.min(now - lastTime, 50);
        lastTime = now;
        position += (target - position) * (1 - Math.exp(-dt / TAU_MS));
        if (Math.abs(target - position) < 0.5) position = target;

        scroller.scrollTop = position;
        lastSet = scroller.scrollTop;
        if (position === target) return stop();
        frame = requestAnimationFrame(step);
    }

    scroller.addEventListener(
        "wheel",
        (event) => {
            if (event.ctrlKey || event.deltaY === 0) return;
            if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;

            // A notched wheel reports whole multiples of 120 (or line mode);
            // anything else is a touchpad or a smooth-scrolling mouse.
            const notch = (event as WheelEvent & { wheelDeltaY?: number })
                .wheelDeltaY;
            const isWheel =
                event.deltaMode === WheelEvent.DOM_DELTA_LINE ||
                (typeof notch === "number" && notch !== 0 && notch % 120 === 0);
            if (!isWheel) {
                stop();
                return;
            }

            // Inner scrolling areas (menus, dialogs) keep their own scrolling.
            for (
                let node = event.target as Element | null;
                node && node !== scroller;
                node = node.parentElement
            ) {
                const overflow = getComputedStyle(node).overflowY;
                if (
                    (overflow === "auto" || overflow === "scroll") &&
                    node.scrollHeight > node.clientHeight
                )
                    return;
            }

            event.preventDefault();
            if (!frame) {
                position = target = scroller.scrollTop;
                lastSet = scroller.scrollTop;
            }
            const notches =
                typeof notch === "number" && notch !== 0
                    ? -notch / 120
                    : Math.sign(event.deltaY);
            const max = scroller.scrollHeight - scroller.clientHeight;
            target = Math.min(max, Math.max(0, target + notches * STEP));
            if (!frame) {
                lastTime = performance.now();
                frame = requestAnimationFrame(step);
            }
        },
        { passive: false },
    );
}
