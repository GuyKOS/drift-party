import type { PlatformEvent } from '../docs/game-kit/naka-platform.client';

/**
 * What the client does once the match has a result, kept apart from the page so it can be tested.
 *
 * On the platform the result screen is the last screen: the platform waits for `leave` before it shows the coin card and goes back
 * to the lobby. So once the result is in, nothing may close it, cover it or reconnect: only the Back button leaves.
 */
export type CloseAction = 'ignore' | 'replaced' | 'reconnect' | 'failed';

export function createEndFlow(platform: boolean, post: (event: PlatformEvent) => void) {
  let ended = false;
  return {
    get ended() { return ended; },
    /** The server announced the result. True the first time only: show the result then; `ended` goes to the platform once. */
    finish(won: boolean): boolean {
      if (ended) return false;
      ended = true;
      if (platform) post({ type: 'ended', won });
      return true;
    },
    /** The result screen's button: on the platform it only leaves (no rematch); on its own it plays again. */
    button: platform ? { text: 'Back to lobby', rematch: false } : { text: 'Play again', rematch: true },
    /** The button was pressed. 'leave' was sent to the platform, or the page should start a new practice match. */
    back(): 'leave' | 'rematch' {
      if (platform) {
        post({ type: 'leave' });
        return 'leave';
      }
      ended = false;
      return 'rematch';
    },
    /** The socket closed. After the result it is ignored: no reconnect and no message over the result. */
    onClose(code: number, terminal: boolean, canResume: boolean): CloseAction {
      if (ended) return 'ignore';
      if (code === 4001) return 'replaced';
      if (terminal) return 'ignore';
      return canResume ? 'reconnect' : 'failed';
    },
    /** Whether a server error (or a mismatched server) may be shown. Never over the result. */
    showsServerProblem(): boolean {
      return !ended;
    },
  };
}

/** Just what the result screen needs of a button (an HTMLButtonElement, or a plain object in a test). */
export type ResultButton = { textContent: string | null; hidden: boolean | string; disabled: boolean; onclick: ((this: never, ev: never) => unknown) | null };

/**
 * The result screen on the platform: one Back button, always shown and enabled, that only sends `leave`; every other
 * button there (menu, race again, next race) is hidden, so there is no rematch and no way out but Back.
 */
export function wirePlatformResult(flow: ReturnType<typeof createEndFlow>, back: ResultButton, others: ResultButton[]): void {
  back.textContent = flow.button.text;
  back.hidden = false;
  back.disabled = false;
  back.onclick = () => flow.back();
  for (const button of others) button.hidden = true;
}
