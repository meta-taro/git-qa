# 配布物に署名する（macOS・Developer ID）

> **秘密の値はこの文書に 1 つも書きません。**何を、どこで作って、どの名前で入れるか、だけです。
> 作成と投入は**人が行います**（`.claude/rules/product-baseline.md` §14）。

---

## なぜ要るか

署名していない `.dmg` は、受け取った人の Mac で **「壊れているため開けません」** になります。
右クリック →［開く］で回避できますが、**配るたびにその説明が要ります。**

git-qa には、もう 1 つ理由があります。

**この道具は、画面収録とアクセシビリティの許可を人に求めます。**
署名していないと識別子が建てるたびに変わるので、**更新のたびに許可を取り直す**ことになります。
判定を置こうとした人が、そのたびに設定画面へ飛ばされます。

---

## git-qa に固有の注意

**`.app` の中に、建てて作った実行ファイルが 3 つ入っています。**

```
git-qa.app/Contents/Resources/resources/
  git-qa-ocr      画面の絵から文字を読む（Vision）
  git-qa-input    前面に出さずに押す（CoreGraphics）
  git-qa-record   窓を録る（ScreenCaptureKit）
```

**公証は、中の実行ファイルが 1 つでも未署名なら通りません。**
Tauri が署名するのは `.app` 本体だけなので、**その前にこの 3 つへ署名します**
（`release.yml` の「同梱する道具に署名する」がやっています）。

---

## 1 回だけの用意（人が行う）

### 1. Developer ID Application 証明書を作る

1. **キーチェーンアクセス** ▸ 証明書アシスタント ▸ **認証局に証明書を要求…**
   - 通称は**用途が分かる名前**にする（他の証明書と鍵が混ざらないように）
   - **「ディスクに保存」＋「鍵ペア情報を指定」**（2048 / RSA）
   - **既にある CSR を使い回さない。**片方が漏れたら両方やり直しになります
2. `developer.apple.com` ▸ Certificates ▸ **＋** ▸ **Developer ID Application**
   - **Profile Type は G2 Sub-CA** を選ぶ（`Previous Sub-CA` は 2027-02-01 で切れます）
   - さきほどの CSR を上げる
3. 落ちてきた `.cer` をダブルクリックしてキーチェーンに入れる

**確かめ方**（秘密は出ません）

```bash
security find-identity -v -p codesigning
#   → "Developer ID Application: <組織名> (<TEAM_ID>)"  が valid で出ること
```

> キーチェーンアクセスの一覧が空に見えることがあります。**⌘Q で閉じて開き直す**と出ます。

### 2. `.p12` に書き出す

**その 1 本だけ**を右クリック ▸ 書き出す ▸ **個人情報交換 (.p12)**。**パスワードを付ける。**

> **一括で書き出さないこと。**手元の全部の秘密鍵が 1 つの `.p12` に入り、
> **関係のない鍵まで Secrets に載ります。**

**秘密鍵はこの Mac の中にしかありません。**`.p12` を失うと、同じ証明書では二度と署名できません。

### 3. 公証用の App 用パスワードを作る

`account.apple.com` ▸ サインインとセキュリティ ▸ **App 用パスワード**。

- **Apple Account のログインパスワードではありません**（`xxxx-xxxx-xxxx-xxxx` の形）
- 最初に聞かれるのは**名札**です（パスワードはそのあとに出ます）
- **表示はその一度きり。**閉じたら作り直し（古いほうは消してよい）

### 4. GitHub の Secrets へ入れる

`Settings ▸ Secrets and variables ▸ Actions` に、**この 6 つの名前**で入れます。

| 名前 | 中身 |
|---|---|
| `APPLE_SIGNING_IDENTITY` | `security find-identity` に出た名前そのまま（**秘密ではありません**） |
| `APPLE_CERTIFICATE` | `.p12` を base64 にしたもの |
| `APPLE_CERTIFICATE_PASSWORD` | ②で付けたパスワード |
| `APPLE_ID` | 開発者アカウントのメール |
| `APPLE_PASSWORD` | ③の **App 用パスワード** |
| `APPLE_TEAM_ID` | チーム ID（**秘密ではありません**） |

**base64 は画面に出さずクリップボードへ入れます。**

```bash
base64 -i <.p12 の場所> | tr -d '\n' | pbcopy
```

**貼り終わったら、別のものをコピーしてクリップボードを流してください。**

---

## 更新用の署名鍵（自動更新・C124）

デスクトップ画面の「入れて再起動する」は、**この鍵で署名された配布物だけ**を取り込みます（Tauri の updater・minisign）。
Apple の証明書とは別の鍵です。**作るのも Secrets へ入れるのも人の作業**（AI は秘密鍵を作らない・置かない・貼らない）。

1. 鍵の対を作る（秘密鍵はリポジトリの外へ。パスワードを付ける）

   ```bash
   cd ~/Documents/GitHub/git-qa && pnpm --filter @git-qa/desktop exec tauri signer generate -w ~/.tauri/git-qa.key
   ```

   出力の **公開鍵**（`dW50cnVzdGVk…` で始まる 1 行）を `packages/desktop/src-tauri/tauri.conf.json` の
   `plugins.updater.pubkey` に入れる（公開鍵は秘密ではないので、リポジトリに入れてよい）。

2. GitHub の Secrets へ入れる

   | 名前 | 中身 |
   |---|---|
   | `TAURI_SIGNING_PRIVATE_KEY` | `~/.tauri/git-qa.key` の中身（1 行） |
   | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 1. で付けたパスワード |

3. 次の `v*` のタグで、Release に `latest.json`・`git-qa.app.tar.gz(.sig)`・`*-setup.exe.sig` が載る。
   **その版を手で入れた機械から先**、新しい版は準備の画面の「入れて再起動する」で入る。

鍵が無いあいだは、更新用の配布物と `latest.json` を作らずに配る（警告が出る）。配布は止まらないが、画面の中からは入れ替えられない。

**鍵をなくすと、配った版は新しい版を受け取れなくなる**（別の鍵で署名した配布物は拒まれる）。鍵は配布を続ける限り同じものを使う。

## 効いているかの確かめ方

タグ（`v*`）を打つと `release` が走ります。**「署名したつもり」で配らない**ために、
ワークフローの中で実物を検めています。

```bash
codesign -dv <git-qa.app>              # Signature=adhoc でないこと／TeamIdentifier が出ること
codesign --verify --deep --strict <git-qa.app>   # 同梱の道具まで見る
xcrun stapler validate <git-qa.app>    # 公証が貼られていること
spctl -a -vv -t exec <git-qa.app>      # 受け取る人と同じ目で見る
```

**材料が揃っていなければ、署名せずに作ります。**ただし黙って作らず、
**「配れない .dmg ができた」と分かる形で警告を出します。**

---

## fork した人・PR を送る人はどうなるか

**何も変わりません。**署名は「プロジェクト」ではなく「配る人」に紐づきます。

| | どうなるか |
|---|---|
| **手元で建てて自分で使う** | ad-hoc のまま建ちます。自分で建てたものなので Gatekeeper も出ません |
| **fork して自分の名前で配る** | **自分の Developer ID が要ります。**`release.yml` は材料が無ければ**署名せずに作り、警告を出します**（落としません）。**識別子（`dev.gitqa.desktop`）も自分のものに変えてください** |
| **PR を送る** | 証明書に触れません。`release` はタグと手動でしか走らないので、**fork の PR に Secrets は渡りません** |

---

## Windows は

**していません。**受け取る側が「WindowsによってPCが保護されました」を踏みます
（［詳細情報］→［実行］で入ります）。

Windows のコード署名証明書は、いまは **OV/EV とも物理トークンか HSM が要る**ので、
CI から署名するには別の段取りが要ります。**内々の試験導入のあいだは踏んでもらう**、
というのがいまの決めごとです。

---

## 期限

- **証明書は 5 年**で切れます。切れる前に作り直して Secrets を入れ替えてください
- **App 用パスワード**は、Apple Account のパスワードを変えると無効になります
