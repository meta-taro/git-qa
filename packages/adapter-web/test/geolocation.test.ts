import { describe, expect, it } from 'vitest';

import type { CdpClient, CdpParams } from '../src/cdp.js';
import { dispatchWebAction } from '../src/adapter.js';

/**
 * **位置を偽る**（2026-12-14・12 月の改善案）。現在地で変わる画面（地図・周りの店）を、
 * 別の街に居るつもりで確かめる。許可を先に与え、座標が無ければ「測れない」にする。
 */
describe('dispatchWebAction — 位置を偽る', () => {
  const fake = () => {
    const sent: { method: string; params: CdpParams }[] = [];
    const cdp: CdpClient = {
      send: (method, params) => {
        sent.push({ method, params: params ?? {} });
        return Promise.resolve({});
      },
      on: () => () => undefined,
      close: () => Promise.resolve(),
    };
    return { sent, cdp };
  };

  it('許可を与えてから、緯度・経度を送る', async () => {
    const { sent, cdp } = fake();
    await dispatchWebAction(cdp, { kind: 'geolocation', at: { lat: 35.68, lng: 139.76 } });
    expect(sent).toEqual([
      { method: 'Browser.grantPermissions', params: { permissions: ['geolocation'] } },
      {
        method: 'Emulation.setGeolocationOverride',
        params: { latitude: 35.68, longitude: 139.76, accuracy: 10 },
      },
    ]);
  });

  it('座標が無ければ「測れない」（座標なしの override）', async () => {
    const { sent, cdp } = fake();
    await dispatchWebAction(cdp, { kind: 'geolocation' });
    expect(sent[1]).toEqual({ method: 'Emulation.setGeolocationOverride', params: {} });
  });
});
