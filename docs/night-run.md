# 夜に流して、朝に読む

無人の実行（`--no-ui`）を毎晩決まった時刻に回し、朝に 1 枚の要約（`pnpm report:run --latest`）で落ちた件と保留の件だけを見る手順です。
無人の実行は `AUTO_PASS` 止まりで、`VERIFIED` は付きません（合格を置くのは、朝に見た人です）。

## 流す命令

```sh
cd <git-qa の場所> && pnpm run:sheet:web <シート.tsv> --no-ui
cd <git-qa の場所> && pnpm report:run --latest > <朝に読む場所>/morning.md
```

- 1 行目の終了コードは `0` 全部通った・`1` 落ちた件が在る・`2` 保留の件が在る。**落ちても 2 行目は回す**（`;` か、別の行で）
- 2 行目は、いちばん新しい実行を Markdown の 1 枚にする。証跡の置き場（`git-qa.json` の `runs`）を変えているなら `--latest <その場所>`
- アプリの相手は `run:sheet:desktop`、Android は `run:sheet`、iPhone は `run:sheet:ios`。コマンドを流すシート（`run:sheet:cli`）は**無人では流せません**（毎回、人が全文を見て押す）

## いちばん踏みやすい穴：時刻で起こすと `pnpm` が見つからない

時刻で起こす仕組み（launchd・タスク スケジューラ・cron）は、**ターミナルの PATH を読みません。**fnm・nvm・nodebrew で入れた node は、ターミナルの中でしか見えません。

```text
/bin/sh: pnpm: command not found
```

**node の在る場所を PATH に足してから流します。**場所はターミナルで `dirname "$(command -v node)"` を打つと分かります。
2026-12-25 に、PATH を `/usr/bin:/bin` だけにした素の環境で上の命令を流し、`pnpm` が見つからずに落ちること、node の場所を足すと流れて朝の 1 枚が出ることを確かめました。

## mac（launchd）

`~/Library/LaunchAgents/<名前>.plist` に置き、`launchctl load` で読み込みます（毎晩 2 時）。

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.git-qa.night</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>cd &lt;git-qa の場所&gt; &amp;&amp; pnpm run:sheet:web &lt;シート.tsv&gt; --no-ui; pnpm report:run --latest &gt; &lt;朝に読む場所&gt;/morning.md</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>&lt;node の在る場所&gt;:/usr/bin:/bin</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>2</integer><key>Minute</key><integer>0</integer></dict>
</dict>
</plist>
```

- **書類（`~/Documents`）・デスクトップ・ダウンロードの中にある git-qa は、launchd からは読めません。**mac のプライバシー保護で、`/bin/sh: …: Operation not permitted`（終了コード 126）で止まります。
  `/bin/sh` にフルディスクアクセスを与えれば通りますが、機械全体の保護を弱めることになります。**保護の掛からない場所（例：`~/git-qa-night`）に別に clone して流す**ほうを勧めます。流す前に `git pull --ff-only && pnpm install --frozen-lockfile` を足せば、毎晩最新の形で流れます
- 画面に窓を出す相手（ブラウザ・デスクトップアプリ）は、**ログインしたままの機械**でしか動きません（launchd の LaunchAgents はログイン中のユーザーで動く）
- 眠っている時刻は起こされません。`pmset` か、省エネルギーの設定で起きる時刻を合わせます

## Windows（タスク スケジューラ）

```bat
schtasks /Create /TN "git-qa night" /SC DAILY /ST 02:00 /TR "cmd /c cd /d <git-qa の場所> && pnpm run:sheet:web <シート.tsv> --no-ui & pnpm report:run --latest > <朝に読む場所>\morning.md"
```

- 「ユーザーがログオンしているときのみ実行する」にします（窓を出す相手のため）
- スタート メニューから起こすものと同じく、Program Files 以外に入れた node は見えません。node をシステム全体に入れるか、`/TR` の中で PATH を足します

## Linux（cron）

```cron
0 2 * * * PATH=<node の在る場所>:/usr/bin:/bin; cd <git-qa の場所> && pnpm run:sheet:web <シート.tsv> --no-ui; pnpm report:run --latest > <朝に読む場所>/morning.md
```

## 朝に読む

`morning.md` は、件数（結果ごと）と、落ちた件・保留の件だけの表（理由と画面の場所）です。`AUTO_PASS` は数だけ。
見て合格なら、その件を画面のある入口で流し直して人が置きます（無人の実行の `AUTO_PASS` を、後から `VERIFIED` に書き換える口はありません）。
