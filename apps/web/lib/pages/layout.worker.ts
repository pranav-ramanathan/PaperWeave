// The layout worker (DESIGN 4.2, "Where the work runs"): breaks every paragraph but the caret's
// and paginates the document, off the main thread. All it does is in `packages/layout/src/
// cache.ts` (`workerHandler`, `LayoutRunner`), which is pure and tested there; this file only
// connects it to the worker's messages. Started by `layout-client.ts`.
//
// It reads no text but the words it is sent, keeps them only in its cache of lines, and logs
// nothing. An exception here reaches the page as the worker's `error` event, and the page
// starts a new worker.
import {
  type LayoutReply,
  type ToWorker,
  workerHandler,
} from '../../../../packages/layout/src/cache.ts';

// The app's type library is the DOM's, not the worker's: say what this scope has.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  postMessage(reply: LayoutReply): void;
};

const handle = workerHandler((reply) => scope.postMessage(reply));
scope.onmessage = (event) => handle(event.data);
