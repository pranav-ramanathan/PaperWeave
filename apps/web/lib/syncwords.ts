// The sync server's words for why it turned a connection away or closed it (apps/sync/src/server.ts),
// as each connection to a file reads them: the editor's own (FileEditor) and those of the other
// files of a paper shown whole in Pages (lib/pages/paper.ts).

// Must match the reason apps/sync/src/server.ts gives when it closes a file.
export const NO_ACCESS = 'no-access';
/** The sync server's word for an edit it will not take for its size. */
export const TOO_LARGE = 'too-large';
/** Its word for closing a connection whose person has sent too many edits lately. */
export const OVER_BUDGET = 'over-budget';
/** Its word for closing a connection that sent more presence (names, cursors) than it reads. */
export const PRESENCE_TOO_LARGE = 'presence-too-large';
/** Its word for a person who has this file open in too many windows already. Not final. */
export const TOO_MANY = 'too-many';
/** How long to wait before connecting again after that: the budget is given back as time goes. */
export const PAUSE_MS = 10_000;
/** Its word, when a connection is turned away, for "not now" as against "no". */
export const TRY_AGAIN = 'try-again';
/** Its word for closing a connection whose sign-in has ended. */
export const SIGNED_OUT = 'signed-out';
/** Its word for closing a connection that sent an edit its person's role cannot make. Final. */
export const READ_ONLY = 'read-only';
