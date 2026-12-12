/** The largest CSV or Excel file an import takes, checked in the browser and on the server. */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

/**
 * The largest request a server action accepts (`next.config.ts`): a file at
 * the import cap plus room for the form's own framing, so it reaches the
 * action and its file-size check instead of a bare 413 from the framework.
 */
export const SERVER_ACTION_BODY_BYTES = MAX_IMPORT_BYTES + 512 * 1024;
