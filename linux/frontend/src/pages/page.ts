/** One of the sidebar's pages. shown/hidden run as the user switches to and away from it. */
export interface Page {
    root: HTMLElement;
    shown?: () => void;
    hidden?: () => void;
}
