import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import type { PlatformEvent } from '../docs/game-kit/naka-platform.client';
import { createEndFlow, wirePlatformResult, type ResultButton } from './end-flow';
import { readdirSync } from 'node:fs';

const platformFlow = () => {
  const sent: PlatformEvent[] = [];
  return { sent, flow: createEndFlow(true, event => sent.push(event)) };
};

test('the result is announced to the platform once, however many ended snapshots arrive', () => {
  const { sent, flow } = platformFlow();
  assert.equal(flow.finish(true), true);
  assert.equal(flow.finish(true), false);
  assert.equal(flow.finish(false), false);
  assert.deepEqual(sent, [{ type: 'ended', won: true }]);
});

test('2: the result screen stays: no timer, close or time sends leave or ends it', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const { sent, flow } = platformFlow();
    flow.finish(false);
    for (const code of [1000, 1006, 4001, 4002]) flow.onClose(code, false, true);
    mock.timers.tick(60 * 60_000);
    assert.equal(flow.ended, true);
    assert.deepEqual(sent, [{ type: 'ended', won: false }]);
  } finally {
    mock.timers.reset();
  }
});

test('3: on the platform the button is Back, sends leave and never offers a rematch', () => {
  const { sent, flow } = platformFlow();
  assert.deepEqual(flow.button, { text: 'Back to lobby', rematch: false });
  flow.finish(true);
  assert.equal(flow.back(), 'leave');
  assert.equal(flow.ended, true);
  assert.deepEqual(sent.at(-1), { type: 'leave' });
});

test('3: the practice game (no platform) keeps Play again and posts nothing', () => {
  const sent: PlatformEvent[] = [];
  const flow = createEndFlow(false, event => sent.push(event));
  assert.deepEqual(flow.button, { text: 'Play again', rematch: true });
  flow.finish(true);
  assert.equal(flow.back(), 'rematch');
  assert.equal(flow.ended, false);
  assert.deepEqual(sent, []);
});

test('3: the Back button is in the result screen and no screen size hides it', () => {
  const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  const result = html.slice(html.indexOf('<section id="results"'), html.indexOf('<p id="help"'));
  assert.match(result, /<button id="again"/);
  assert.doesNotMatch(result, /<button id="again"[^>]*\b(hidden|disabled)\b/);
  const css = readFileSync(new URL('./race/race.css', import.meta.url), 'utf8');
  for (const [, rule] of css.matchAll(/#again[^{,]*(?:,[^{]*)?\{([^}]*)\}/g)) {
    assert.doesNotMatch(rule, /display:\s*none|visibility:\s*hidden|opacity:\s*0[;}]|pointer-events:\s*none/, rule);
  }
});

test('4: after the result a closed socket or a deleted room neither reconnects nor shows another screen', () => {
  const { flow } = platformFlow();
  flow.finish(true);
  assert.equal(flow.onClose(1006, false, true), 'ignore'); // connection lost
  assert.equal(flow.onClose(4002, false, true), 'ignore'); // room expired and deleted
  assert.equal(flow.onClose(4001, false, true), 'ignore'); // seat replaced
  assert.equal(flow.onClose(1000, true, false), 'ignore');
  assert.equal(flow.showsServerProblem(), false); // a server error does not cover the result
});

test('4: before the result the socket still reconnects and errors still show', () => {
  const { flow } = platformFlow();
  assert.equal(flow.onClose(1006, false, true), 'reconnect');
  assert.equal(flow.onClose(1006, false, false), 'failed');
  assert.equal(flow.onClose(4001, false, true), 'replaced');
  assert.equal(flow.onClose(1006, true, true), 'ignore');
  assert.equal(flow.showsServerProblem(), true);
});

const button = (): ResultButton => ({ textContent: 'Race again', hidden: true, disabled: true, onclick: null });

test('3: the race result on the platform has one Back button, shown and enabled, and it only sends leave', () => {
  const { sent, flow } = platformFlow();
  const back = button(), menu = button(), next = button();
  menu.hidden = next.hidden = false;
  flow.finish(false);
  wirePlatformResult(flow, back, [menu, next]);
  assert.equal(back.textContent, 'Back to lobby');
  assert.equal(back.hidden, false);
  assert.equal(back.disabled, false);
  assert.equal(menu.hidden, true, 'no menu (and so no restart or garage) on the result screen');
  assert.equal(next.hidden, true, 'no next race');
  (back.onclick as () => void)();
  assert.deepEqual(sent, [{ type: 'ended', won: false }, { type: 'leave' }]);
  assert.equal(flow.ended, true, 'Back never starts another race');
});

test('2: on the platform the race page has no timer or code path that leaves or closes the result by itself', () => {
  const main = readFileSync(new URL('./race/main.ts', import.meta.url), 'utf8');
  const net = readFileSync(new URL('./race/net.ts', import.meta.url), 'utf8');
  // leave is sent only from the Back button (end-flow.ts); the pages never post it themselves.
  for (const source of [main, net]) assert.doesNotMatch(source, /type:\s*'leave'/);
  // The result screen is hidden only when a new practice race starts, and that never runs online.
  assert.equal(main.match(/results\.hidden = true/g)?.length, 1);
  assert.match(main, /function restart\(\) \{\r?\n  if \(online\) return;/);
});

test('4: after the result the race connection neither reconnects nor shows a problem', () => {
  const net = readFileSync(new URL('./race/net.ts', import.meta.url), 'utf8');
  assert.match(net, /if \(endFlow\.showsServerProblem\(\)\) onStatus\(/, 'server errors go through the end flow');
  assert.match(net, /switch \(endFlow\.onClose\(/, 'closed sockets go through the end flow');
  assert.match(net, /!terminal && !endFlow\.ended\) connect\(\)/, 'a pending reconnect stops once the result is in');
});

test('6: no client code navigates the platform page', () => {
  const files = (dir: URL): URL[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(new URL(entry.name + '/', dir)) : entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [new URL(entry.name, dir)] : []);
  for (const file of files(new URL('./', import.meta.url))) {
    const source = readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /window\.(top|parent)\.location|\btop\.location|parent\.location|window\.top\b/, file.pathname);
  }
});
