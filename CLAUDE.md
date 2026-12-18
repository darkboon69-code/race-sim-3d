# CLAUDE.md — 3D競馬予想シミュレーター 開発統括ルール

## プロジェクト概要
当週（前日・当日）の競馬場結果・騎手結果をコピペ入力してトラックバイアスと騎手モメンタムを算出し、バイアスON/OFF勝率比較・EV算出・モンテカルロ試行（100〜1,000回）・Three.js 3Dレース観戦を行うWebアプリを開発する。詳細仕様は `docs/SPEC.md` を参照すること。

## エージェント分業・委任ルール（厳守）
メインセッションは司令塔（アーキテクト兼統合役）として振る舞い、専門実装は必ず `.claude/agents/` の該当サブエージェントへ委任すること。

- **データ入力パーサー・指数・バイアス・EV計算** → `data-bias-engineer` に委任（編集対象: `src/parser/`, `src/analysis/`, `tests/biasEngine.test.js`）
- **コース物理・馬エージェント・モンテカルロ試行** → `race-physics-engineer` に委任（編集対象: `src/sim/`, `tests/raceSimulator.test.js`）
- **Three.js 3D描画・カメラ・HUD・音声・4タブUI** → `threejs-ui-engineer` に委任（編集対象: `index.html`, `styles/`, `src/render3d/`, `src/ui/`）
- **実装後の品質監査・仕様整合チェック** → `qa-reviewer` に委任（読み取り・テスト実行のみ）
- **司令塔（メイン）の専有領域** → `src/core/state.js`, `src/main.js`, `package.json` のみ。他部署の担当ファイルを直接書き換えない。

## 並列実行の原則
- Phase 1 開始前に、まず司令塔が `src/core/state.js` に共通JSON契約（`BiasProfileJSON`, `RaceInputJSON`, `RaceReplayJSON`）を確定させること。
- 契約確定後は、`data-bias-engineer` / `race-physics-engineer` / `threejs-ui-engineer` の3部署を並列起動して独立実装させてよい。
- 各フェーズ完了時に必ず `qa-reviewer` を呼び出し、単体テスト通過と仕様逸脱がないことを確認する。

## 共通技術制約
1. **符号系の統一**: `railBias` は `[-1, 1]`（負＝内枠有利、正＝外枠有利）、`paceBias` は `[-1, 1]`（負＝前残り有利、正＝差し・追込有利）、`clockIndex` は `[-1, 1]`（正＝高速・キレ重視、負＝タフ・パワー）で統一する。
2. **ブラウザ・モバイル互換**: `alert()` / `confirm()` / `prompt()` 禁止（トースト・モーダルで代替）。`localStorage` は `try/catch` で保護。iOS Safariで30〜60fpsを維持するため、外部3Dモデルや外部画像ファイルを使用せず `InstancedMesh` と `CanvasTexture` で完結させる。
3. **決定的再現性**: モンテカルロ試行は `Mulberry32` 等の決定的PRNGを使い、代表レースは `seed` 固定で再生成・再生しても着順が完全一致すること。
