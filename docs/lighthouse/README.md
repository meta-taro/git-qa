# Lighthouse の記録（配布ページ）

配布ページ（`site/`）を Lighthouse で測った結果。**次に測ったときに比べられるように**、測った日ごとに HTML の報告を置く。

測り方（本番の URL・モバイルとデスクトップ）：

```bash
pnpm dlx lighthouse https://meta-taro.github.io/git-qa/ --output=html --output-path=docs/lighthouse/<日付>/top-mobile
pnpm dlx lighthouse https://meta-taro.github.io/git-qa/ --preset=desktop --output=html --output-path=docs/lighthouse/<日付>/top-desktop
```

| 日付 | ページ | 端末 | Performance | Accessibility | Best Practices | SEO | 下がった理由 |
|---|---|---|---|---|---|---|---|
| 2026-12-24 | トップ | モバイル | 100 | 96 | 100 | 100 | フッターの文の中のリンクが色だけで見分けられる |
| 2026-12-24 | トップ | デスクトップ | 100 | 96 | 100 | 100 | 同上 |
| 2026-12-24 | ロードマップ | モバイル | 100 | 98 | 100 | 100 | 見出しが h1 の次に h3（段を飛ばす） |
| 2026-12-24 | ロードマップ | デスクトップ | 100 | 98 | 100 | 100 | 同上 |

2026-12-24 の 4 本は、アクセス解析（Google アナリティクス）と頭の追加を出す**前**の本番。下がった 2 つは同じ日に直した（文の中のリンクに下線・ロードマップと事例の一覧の見出しを h2 に）。出たあとに測り直して、この表に足す。
