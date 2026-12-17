# iPhone / iPad を押す（WebDriverAgent を起こす）

git-qa は iPhone / iPad を **USB で映して見る・絵から文字を読む**ところまでは、端末に何も入れずにできます。
**押す・打つ**には、端末の中で動く **WebDriverAgent**（WDA）の口が要ります（決定 C99）。

WDA は Appium のプロジェクトが公開している OSS（BSD ライセンス）です。git-qa には同梱していません。
**署名して端末へ入れるのは人の作業**です（Apple の開発者アカウントと、署名の鍵を使うため）。
git-qa は、人が起こした口の URL を `GIT_QA_IOS_WDA` で受け取って使うだけです。

---

## 要るもの

| | |
|---|---|
| Mac | **端末の iOS に対応した Xcode** が入っていること（下の「踏んだ穴 4」） |
| Apple の開発者アカウント | 組織のものを推します。署名の有効期限が約 1 年で、署名し直しは年 1 回程度です（無料の Apple ID でもできますが、7 日ごとに署名し直しが要ります） |
| iPhone / iPad | **デベロッパモード**が ON（設定 → プライバシーとセキュリティ）。Mac を「信頼」済み |
| 網 | **Mac と端末が同じ網にいること**（口は端末の網のアドレスで開きます） |

---

## 起こし方（初回）

### 1. WebDriverAgent を取ってくる（git-qa の外に置く）

```bash
git clone --depth 1 https://github.com/appium/WebDriverAgent.git
open WebDriverAgent/WebDriverAgent.xcodeproj
```

### 2. Xcode で署名を設定する

左の一覧でいちばん上の `WebDriverAgent` を選び、TARGETS の次の 2 つで「Signing & Capabilities」を開く。

| ターゲット | すること |
|---|---|
| `WebDriverAgentLib` | **Automatically manage signing** を ON、**Team** を選ぶ |
| `WebDriverAgentRunner`（末尾に `_tvOS` などが無いもの） | 同じく ON・Team を選び、**Bundle Identifier を自分の組織のものに変える**（例 `com.example.WebDriverAgentRunner`） |

### 3. 端末の準備

- ロックを解除し、**自動ロックを「なし」**にする（途中で画面が落ちると切れます）
- USB で繋ぎ、「このコンピュータを信頼」

### 4. 建てて起こす（**初回は自分の端末で打つ**）

```bash
cd WebDriverAgent
xcodebuild -project WebDriverAgent.xcodeproj -scheme WebDriverAgentRunner \
  -destination 'id=<端末の識別子>' \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration test
```

- 端末の識別子は `xcrun xctrace list devices` の括弧の中です
- **ケーブルが無くても入ります。**一度ペアリングした端末が同じ網にいれば、Xcode は網越しに建てて入れます
  （2026-10-13・iPad mini・iOS 26.6.1 で確かめた。Mac と端末が別の網の区切りにいても、互いに届けば入った）
- `-allowProvisioningDeviceRegistration` は、**端末を開発者アカウントに登録**します（未登録だと署名できません）
- 途中で「codesign がキーチェーンの鍵を使おうとしています」と出たら、Mac のパスワードを入れて**「常に許可」**
- 端末に「信頼されていないデベロッパ」と出たら、端末の 設定 → 一般 → VPN とデバイス管理 で信頼する

うまくいくと、次の行が出て**止まらずに動き続けます。**これが口です。止めずに置いておきます。

```
ServerURLHere->http://<端末のアドレス>:8100<-ServerURLHere
```

### 5. git-qa に渡す

```bash
export GIT_QA_IOS_WDA=http://<端末のアドレス>:8100
pnpm doctor          # 「✓ iPhone を押す口 — WebDriverAgent … 端末 iOS …」と出れば使えます
pnpm run:sheet:ios <検証シート.tsv>
```

**2 回目からは手順 4 だけ**で起こせます（署名が切れるまで）。

---

## 映す道具を使わず、口だけで動かす（Windows 向け）

USB で映す道具（`git-qa-ios`）は macOS でしか建ちません。**口（WDA）だけでも動きます：**

- 端末の名前と iOS の版は、口に聞きます
- 判定のための画面の絵は、口で撮ります
- 人が見る映像は、口の MJPEG（同じアドレスの **9100 番**）から取ります
- **画面の文字は、絵から読む道具（`git-qa-ocr`・macOS だけ）が無ければ、口が返す部品の名前から読みます**（押す所を探すのも、判定で文字を見るのも）

```bash
export GIT_QA_IOS_WDA=http://<端末のアドレス>:8100
pnpm run:sheet:ios <検証シート.tsv>
```

映す道具が無ければ（macOS 以外なら）、自動でこの形になります。macOS で試すときは `GIT_QA_IOS_ONLY_WDA=1` を足します
（絵から読む道具も使わず、Windows と同じ形で動きます）。

- 端末と Windows 機が別の網にいて口に届かないときは、`ios forward 8100 8100` と `ios forward 9100 9100`（go-ios）で手元へ引き込み、
  `GIT_QA_IOS_WDA=http://127.0.0.1:8100` を渡します（2026-10-13・Windows で確かめた）
- **自動ロックは「なし」に。**端末が眠ると USB が繋がり直し、トンネルが切れて口も落ちました（約 1 分おき）

- **確かめたこと**（macOS・iOS 17.5.1）：口だけで検証シートを無人で通した

### Xcode を使わずに口を起こす（go-ios）

**一度 Mac で建てて端末へ入れた WDA は、Xcode なしで起こせます**（2026-10-13・macOS で確かめた）。
[go-ios](https://github.com/danielpaulus/go-ios)（MIT）は macOS・Windows・Linux 向けの実行ファイルを配っています。

```bash
ios tunnel start --userspace     # iOS 17 以降は先にトンネルが要る。--userspace なら管理者権限は要らない。止めずに置く
ios runwda \
  --bundleid=<Runner の Bundle ID>.xctrunner \
  --testrunnerbundleid=<Runner の Bundle ID>.xctrunner \
  --xctestconfig=WebDriverAgentRunner.xctest \
  --udid=<端末の識別子>             # これも止めずに置く。口は端末の網のアドレスの 8100 番で開く
```

- `<Runner の Bundle ID>` は手順 2 で変えたもの（例 `com.example.WebDriverAgentRunner`）。末尾に `.xctrunner` を付けます
- 端末の識別子は `ios list` で出ます
- 起こしたあとは、上の「口だけで動かす」と同じです（`GIT_QA_IOS_WDA=http://<端末のアドレス>:8100`）
- 「Cannot parse test suite start date」という警告が出ることがあります（端末の言語が日本語のとき）。動作には関係しません

**確かめたこと**（macOS・go-ios 1.3.2・iPhone Xs・iOS 18.7）：
トンネル → `runwda` で口が起き、口だけの形で検証シートが流れた（起動・押す・読む・判定）。
**窓のライブ映像も、口の MJPEG から映った**（USB で映す道具は使っていない）。

**Windows で確かめたこと**（2026-10-13・Windows 11 ARM64・go-ios 1.3.2）：

- **Apple Devices アプリ**（Microsoft Store）を入れないと、`ios list` は `dial tcp 127.0.0.1:27015: … actively refused it` で落ちます。
  入れて使用許諾に同意し、端末を挿し直すと、`ios list` に端末の識別子が出ました
- go-ios の Windows 版（`go-ios-win.zip`・中身は x64 の `ios.exe`）は、**ARM64 の Windows でもそのまま動きました**
- **USB の記述子の失敗（「不明な USB デバイス」・VID_0000）や数秒での切断は、ケーブルが原因でした。**
  Mac で問題の無いケーブルでも起きました。別のケーブルに替えると安定しました
- `go-ios agent is not running …` という警告は毎回出ますが、`ios list` には関係しません

### go-ios の 3 本を git-qa に立てさせる（`GIT_QA_IOS_GO`）

トンネル・`runwda`・`forward` を手で立てる代わりに、git-qa に立てて見張らせられます（2026-10-20）。
`pnpm run:sheet:ios` と MCP のどちらでも効きます。

```powershell
$env:GIT_QA_IOS_GO = "C:\tools\go-ios\ios.exe"                          # go-ios の場所
$env:GIT_QA_IOS_UDID = "<端末の識別子>"                                    # ios list で出る
$env:GIT_QA_IOS_WDA_BUNDLE = "<Runner の Bundle ID>.xctrunner"
pnpm run:sheet:ios <検証シート.tsv>
```

- 順に **トンネル → 繋がったら `runwda` → 6 秒おいて `forward` 8100 / 9100 → `/status` が ready** で始めます。窓は出しません
- **USB が繋がり直したら立て直します。**トンネルは居座って自分で張り直すので触らず、張り直したのを見てから `runwda` と `forward` を立て直します。
  `runwda` だけが終わったときも立て直します。終わった理由（go-ios の言葉）を `[git-qa]` の行に出します
- 開発用のディスクイメージが載っていないと言われたら、**1 度だけ** `ios image auto` で載せてから立て直します（初回は取ってきます）。
  go-ios の作業場所は一時フォルダの `git-qa-go-ios` です。go-ios は今いる所に端末と組むための名乗り（`selfIdentity.plist`）と
  ディスクイメージを書くので、プロジェクトの中で手で打つと、そこに残ります（commit しないでください）
- `GIT_QA_IOS_WDA` を渡しているときは、そちらを使います（人が立てた口を奪いません）
- 終わるときに、立てたものは全部止めます
- 準備は 3 分待ちます。できなければ、理由を言って止まります。**端末のロックは外しておいてください**

**確かめたこと**（macOS・go-ios 1.3.2・iPhone Xs・iOS 18.7.10）：立てる・落ちたのを知る・理由を出す・
ディスクイメージを載せる・終わるときに全部止める。**準備完了まで通したのは、まだです**
（`runwda` が `cannot initiate a IDE session: Timed out …` で終わり続けた。端末のロックを外して確かめ直す）。
**Windows ではまだ試していません。**

**まだ確かめていないこと（Windows）**：その先（トンネル → `runwda` → git-qa で流す）。**WDA を端末へ入れる（建てて署名する）ところは Mac が要ります**（初回と、署名が切れたとき）。

---

## シミュレータで押す（端末なし・Mac だけ）

iPhone / iPad の実機が無くても、**Xcode の iOS シミュレータで同じ道が通ります**（2026-12-17 に確かめた）。
署名も開発者アカウントも要りません（シミュレータ向けは署名なしで建ちます）。

```bash
# 1. 使えるシミュレータの id を見る（名前ではなく id で指す。下の「踏んだ穴 6」）
xcrun simctl list devices available

# 2. WDA を建てて、シミュレータで起こす（終わるまで前面を占めるので、別の窓で）
cd <WebDriverAgent を置いた所>
xcodebuild -project WebDriverAgent.xcodeproj -scheme WebDriverAgentRunner \
  -destination 'platform=iOS Simulator,id=<シミュレータの id>' \
  -derivedDataPath <建てたものの置き場> CODE_SIGNING_ALLOWED=NO test
# 出力に ServerURLHere->http://127.0.0.1:8100<-ServerURLHere が出れば起きています（初回は数分）

# 3. 口が答えるか
curl -s http://127.0.0.1:8100/status

# 4. git-qa に渡す（シミュレータは USB に居ないので、口だけの形で）
cd <git-qa を置いた所> && GIT_QA_IOS_WDA=http://127.0.0.1:8100 GIT_QA_IOS_ONLY_WDA=1 pnpm run:sheet:ios <検証シート.tsv> --no-ui
```

- 終わったら `xcodebuild` を Ctrl-C で止め、`xcrun simctl shutdown <シミュレータの id>` でシミュレータを閉じます
- **確かめたこと**（macOS・Xcode 27・iPad (A16) の iPadOS 27.0 シミュレータ）：設定アプリを識別子で起動し、「情報」を押して「機種名」が出たことを無人で判定した（AUTO_PASS）
- iPad の設定アプリは左右 2 枚組で、「情報」の行は起動した時点で見えています。**押して初めて出る字**（「機種名」など）を期待結果にしないと、「押す前から在った」で判断保留になります

---

## 踏んだ穴

| | 出たもの | 抜け方 |
|---|---|---|
| 1 | Bundle Identifier が `com.facebook…` のままで、署名できない | 手順 2 で自分の組織のものに変える |
| 2 | `Device "…" isn't registered in your developer account` | `-allowProvisioningDeviceRegistration` を付けて走らせる（端末が開発者アカウントに 1 台登録されます） |
| 3 | `errSecInternalComponent`（CodeSign failed） | 裏で走らせた `xcodebuild` は、キーチェーンの許可を聞けずに落ちる。**初回は自分の端末で打ち**、出た許可で「常に許可」を押す |
| 5 | 期待結果の文字が「現れなかった」で `FAIL` | 前のケースで画面をなぞったままだと、その文字が画面の外にある。**期待結果には、その時に見えている文字を選ぶ** |
| 4 | `needs to be prepared for development`・`ddiServicesAvailable: false` | **Xcode が端末の iOS に対応していない。**Xcode（必要なら macOS も）を、端末の iOS に対応した版にする。対応していない Mac では、その iOS の端末は使えません |
| 6 | シミュレータ向けの `xcodebuild` が `Unable to find a device matching the provided destination specifier`（`name=iPhone 15 Pro` などで指した） | 名前では当たらない機械がある（iPhone の runtime が入っていても、建てられる行き先に出ない）。`xcrun simctl list devices available` の **id** で指す |
| 7 | 同じシートを続けて流すと、1 件目の `アプリを起動する` → `「〇〇」が表示される` が「押す前から在った」で判断保留 | 前の回のアプリが前面に残っていて、起動の前の画面にその字が在る。起動は止めてから開き直すが、**押す前の画面**は前の回のまま。1 件目の前に `Home キーを押す` の手順を入れるか、流す前にアプリを閉じる |

---

## いまできること・まだ無いもの

- **押す**（画面の文字で指す・座標で指す）・**打つ**（焦点の欄へ。欄を指せば先に押す）・**なぞる**
- 口があるときは、**判定のための画面の絵も WDA から取ります**（USB で映す口は、前のプロセスが手放した直後に 10 秒以上見えなくなり、手順ごとに撮ると落ちたため）。人が見る映像は、これまでどおり USB で映します
- **何をどう押したか**は、証跡の手順に残ります
- **実機での確認**（iOS 17.5.1）：
  - 絵から「設定」を探して押し、設定アプリが開いた
  - 検証シートを無人で通した（`pnpm run:sheet:ios <シート> --no-ui`）。押す・画面を読む・判定まで、人の手を使わずに流れた
- **アプリを起動する**：シートの `# 行き先:` に**識別子（Bundle ID）**を書き、手順に `アプリを起動する`
  （例 `# 行き先: com.apple.Preferences`）。名前（「設定」）からは起動しません（別のアプリを起こさないため）
- **キー**：`Enter キーを押す`（改行として打つ）・`Home キーを押す`（ホーム画面へ戻る）・`Back キーを押す`（1 つ前の画面へ戻る）。iOS には物のキーが無いので、送れるのはこの 3 つだけです
  - **Back は、画面左上の「<」を押し、無ければ左端から右へなぞります**（2026-10-15）。どちらでも画面が変わらなければ、戻れたことにせず止まります。
    **ホーム画面では止まります**（左端からなぞるとウィジェットの画面が開き、戻れたように見えてしまうため）
- **アプリは、いったん止めてから起動します**（2026-12-17・Android の `force-stop` → 起動と同じ）。前の回で開いたままのページからは始まりません。
  それより前（止めずに開いていた頃）に書いたシートで、起動の後に `Back キーを押す` を入れて一覧へ戻していたものは、その行が「戻れない」で止まるので外してください
- **シミュレータでも同じ道が通ります**（上の「シミュレータで押す」）
- **まだ無いもの**：長押し
