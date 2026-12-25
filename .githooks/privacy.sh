#!/bin/sh
# 個人情報の検査を、手元の禁止語の一覧つきで走らせる（commit 前と push 前で同じものを使う）。
# 一覧は人の名前そのものなので、リポには置かない。このリポの持ち主の手元で一覧が無ければ、飛ばさずに止める。
LIST="${GIT_QA_DENY_WORDS_FILE:-$HOME/.claude/deny-words.txt}"
REQUIRED=0
git remote get-url origin 2>/dev/null | grep -Eq '[/:]meta-taro/git-qa(\.git)?$' && REQUIRED=1
OSS_DENY_WORDS="$(cat "$LIST" 2>/dev/null)" OSS_DENY_WORDS_REQUIRED="$REQUIRED" \
  exec bash .github/scripts/oss-privacy-check.sh "$@"
