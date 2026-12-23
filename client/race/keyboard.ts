const driftKeys = ['Space', 'ShiftLeft', 'ShiftRight'];
export const driftPressed = (keys: Set<string>) => driftKeys.some(code => keys.has(code));

export function pressKey(keys: Set<string>, event: Pick<KeyboardEvent, 'code' | 'repeat' | 'shiftKey'>) {
  // A missed Shift release can be recovered from the next keyboard event.
  if (!event.shiftKey) {
    keys.delete('ShiftLeft');
    keys.delete('ShiftRight');
  }
  // Holding a key across a focus change or race reload can generate orphan repeats.
  if (event.repeat && driftKeys.includes(event.code)) return false;
  keys.add(event.code);
  return true;
}
