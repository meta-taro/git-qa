/**
 * **新しい版を、その場で入れて再起動する**（2026-12-13・C124）。
 *
 * 2026-09-18 から準備の画面は「新しい版が出ています」と言い、押すと配布ページを開いていた（C71）。
 * **それでは入れ替わらなかった。**この文書を書いている機械の git-qa も、v0.2.1 が出て 2 週間、
 * 0.2.0 のままだった。同じ系列のデスクトップ製品はみな、画面の中で入れ替えられる。
 *
 * ここは **進み具合の畳み込みだけ**（Tauri を知らない。検査は happy-dom で足りる）。
 * 取り込む・入れ替える・再起動するの呼び出しは `client.ts` が持つ。
 *
 * **黙って入れ替えない。**出ていることを言い、押した人がいるときだけ進む（C71 の趣旨は残す）。
 */

export type InstallProgress =
  | { readonly kind: 'idle' }
  | { readonly kind: 'downloading'; readonly downloaded: number; readonly total?: number }
  | { readonly kind: 'installing' }
  | { readonly kind: 'failed'; readonly reason: string };

/** `@tauri-apps/plugin-updater` の `downloadAndInstall` が流す出来事。**ここでは形だけ借りる。** */
export type DownloadEvent =
  | { readonly event: 'Started'; readonly data: { readonly contentLength?: number } }
  | { readonly event: 'Progress'; readonly data: { readonly chunkLength: number } }
  | { readonly event: 'Finished' };

/** 出来事を 1 つ畳み込む。**壊さない**（前の値はそのまま、新しい値を返す）。 */
export function foldDownload(progress: InstallProgress, event: DownloadEvent): InstallProgress {
  switch (event.event) {
    case 'Started': {
      const total = event.data.contentLength;
      // 大きさを言わない相手もある。**0 を「0 バイト」と読まない。**
      return total === undefined || total <= 0
        ? { kind: 'downloading', downloaded: 0 }
        : { kind: 'downloading', downloaded: 0, total };
    }
    case 'Progress': {
      const before = progress.kind === 'downloading' ? progress : { downloaded: 0 };
      const downloaded = before.downloaded + event.data.chunkLength;
      return 'total' in before && before.total !== undefined
        ? { kind: 'downloading', downloaded, total: before.total }
        : { kind: 'downloading', downloaded };
    }
    case 'Finished':
      // 取り込みは終わった。**入れ替えはこのあと**（プラグインの中で続く）。
      return { kind: 'installing' };
  }
}

/**
 * 進み具合を百分率で。**全体の大きさが分からなければ `undefined`**
 * （作った数を出すより、出さないほうがよい）。
 */
export function downloadPercent(progress: InstallProgress): number | undefined {
  if (progress.kind !== 'downloading' || progress.total === undefined) return undefined;
  return Math.min(100, Math.max(0, Math.round((progress.downloaded / progress.total) * 100)));
}
