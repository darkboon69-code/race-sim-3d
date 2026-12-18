# 蒼氷の古代神殿（d2）拡張 — 作業ガイド

## ファイル構成
- `src/game.html` : **作業対象**（Base64を `__ASSET_n__` に置換済み。行番号は元HTMLと同一）
- `src/assets.json` : 退避したBase64（編集禁止）
- `dungeon_rpg.html` : 納品用の単一HTML（build.pyで生成。直接編集しない）
- `tools/strip.py` / `tools/build.py` : 分離／再結合（再結合時にBase64の欠落を検出）
- `docs/` : 設計書（分割版）。作業は該当フェーズのファイルだけ読む。

## 作業ルール（コンテキスト節約）
1. `src/game.html` を丸ごと読まない。`docs/symbol-map.md` の行番号から `offset/limit` で局所的に読む。
2. 編集は `Edit` の局所置換のみ。編集後は行番号がずれるので symbol-map を `grep -n` で更新。
3. ビルド: `python3 rpg/tools/build.py rpg/src/game.html rpg/src/assets.json rpg/dungeon_rpg.html`
4. 各フェーズ終了時に `docs/99_qa_checklist.md` の該当項目を確認しコミット。
5. 非破壊: SAVE_KEY / SAVE_SLOTS_KEY / `DRPG1:` / 既存d1挙動・Base64は変更しない。
