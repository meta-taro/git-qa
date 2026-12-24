/** 実行の名前（`runs/` の下のフォルダ）。`20261225-020000` の形。 */
const RUN_NAME = /^\d{8}-\d{6}$/;

/**
 * いちばん新しい実行の名前。**名前が日時なので、文字の順がそのまま時の順。**
 * 日時の形でない名前（手で置いたフォルダ・隠しファイル）は数えない。
 */
export function latestRunName(names: readonly string[]): string | undefined {
  return names
    .filter((name) => RUN_NAME.test(name))
    .sort()
    .at(-1);
}
