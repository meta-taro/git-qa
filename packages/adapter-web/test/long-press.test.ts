import { describe, expect, it } from 'vitest';

import type { CdpClient } from '../src/cdp.js';
import { dispatchWebAction } from '../src/adapter.js';

/** **長押し**（2026-12-14）。押して、止めて、離す。間を空けないと、ただのクリックになる。 */
describe('dispatchWebAction — 長押し', () => {
  it('mousePressed のあと、言われた長さ止めてから mouseReleased', async () => {
    const sent: { at: number; type: unknown }[] = [];
    const cdp: CdpClient = {
      send: (_method, params) => {
        sent.push({ at: Date.now(), type: params?.['type'] });
        return Promise.resolve({});
      },
      on: () => () => undefined,
      close: () => Promise.resolve(),
    };

    await dispatchWebAction(cdp, {
      kind: 'longPress',
      target: { at: 'point', x: 10, y: 20 },
      durationMs: 120,
    });

    expect(sent.map((s) => s.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased']);
    const pressed = sent[1] as { at: number };
    const released = sent[2] as { at: number };
    expect(released.at - pressed.at).toBeGreaterThanOrEqual(100);
  });
});
