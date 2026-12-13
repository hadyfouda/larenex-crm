/** SheetJS is large: load it only when an Excel import or export runs. */
let xlsx: Promise<typeof import("xlsx")> | undefined;

export const loadXlsx = () => (xlsx ??= import("xlsx"));
