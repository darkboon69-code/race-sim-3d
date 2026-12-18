# 3D競馬予想シミュレーター Claude Code 開発企画書（エージェント編成・設計仕様・指示書）

本書は、`Horse_Racing_3d_Simulator_Spec.md` の仕様を **Claude Code のマルチエージェント（Custom Subagents）体制** でそのまま開発・実装するためのプロジェクト企画書兼マスター指示書である。プロジェクトルートに本書を配置し、記載された `CLAUDE.md` と `.claude/agents/*.md` を生成させることで、司令塔（メインセッション）と4つの専門部署による並列・分業開発を即座に開始できる。

## 1. プロジェクト概要と技術選定

### 1.1 開発ゴール
「基礎能力・独自指数」に「当週（前日・当日）の当該競馬場結果（トラックバイアス）」と「当週（前日・当日）の騎手結果（騎手モメンタム）」をコピペ入力で統合し、モンテカルロ一括試行によるバイアスON／OFF勝率比較・EV（期待値）算出・特注穴馬抽出と、Three.jsによる3Dレース観戦を一体化したWebアプリを構築する。

### 1.2 推奨技術スタック（PC・iPhone両対応）
- **言語・モジュール**: Vanilla JavaScript（ES Modules）または TypeScript（Vite利用時）。初期立ち上げの速さとローカル・iPhoneでの扱いやすさを重視し、**Vite + Vanilla JS（ES Modules）** を標準とする（`vite-plugin-singlefile` 等で単一HTML書き出しも可能）。
- **UI**: HTML5 + CSS3（レスポンシブ4タブ、16:9ゼロスクロールレース画面、iOS `safe-area-inset-bottom` 対応）。
- **3D描画**: Three.js（外部3Dモデル・外部画像不使用、`InstancedMesh`＋`CanvasTexture` によるプロシージャル軽量描画）。
- **音声**: Web Audio API（蹄音・歓声・BGM合成、`visibilitychange` / `pageshow` によるiOSバックグラウンド復帰対応）。
- **テスト**: Vitest（パーサー・バイアス数式・物理エンジンのヘッドレス単体テスト）。

### 1.3 ディレクトリ構成と部署ごとの編集権限（競合防止設計）
複数サブエージェントの同時編集による上書き競合を防ぐため、**1エージェント＝担当フォルダ専有** を原則とする。

```text
race-sim-3d/
  CLAUDE.md                         [司令塔] 共通ルール・JSON契約・委任ポリシー
  docs/
    SPEC.md                         [司令塔] 本企画書のマスター仕様（参照専用）
  .claude/
    agents/
      data-bias-engineer.md         [部署1] データ・指数設計班
      race-physics-engineer.md      [部署2] レース物理・シミュレーション班
      threejs-ui-engineer.md        [部署3] 3D描画・UI/UX班
      qa-reviewer.md                [部署4] 検証・コードレビュー班（読取＋テスト実行）
  index.html                        [部署3] エントリHTML
  styles/
    main.css                        [部署3] 4タブ・16:9・HUDスタイル
  src/
    main.js                         [司令塔] 初期化・タブ切替・モジュール結線
    core/
      state.js                      [司令塔] 共有状態ストア・JSONスキーマ契約
    parser/
      inputParser.js                [部署1] 3種コピペパーサー＆(B)→(C)自動集計
    analysis/
      biasEngine.js                 [部署1] 偏差値・馬場/騎手バイアス・ON/OFF比較・EV・特注馬
    sim/
      coursePresets.js              [部署2] JRA/NARコース定義パラメータ
      raceSimulator.js              [部署2] 6段階物理ループ・モンテカルロ2パス・代表抽出
    render3d/
      sceneManager.js               [部署3] Three.jsシーン・コース・馬体・バイアスヒートマップ
      cameraHudAudio.js             [部署3] 5種カメラ・HUD更新・Web Audio合成＆復帰制御
    ui/
      tabInput.js                   [部署3] タブ1：データ入力
      tabAnalysis.js                [部署3] タブ2：バイアス解析＆予想比較
      tabRaceView.js                [部署3] タブ3：3Dレース観戦
      tabVerifyStorage.js           [部署3] タブ4：答え合わせ・JSON/TSV入出力
  tests/
    biasEngine.test.js              [部署1] パーサー＆バイアス計算の単体テスト
    raceSimulator.test.js           [部署2] 物理・シード再現性・モンテカルロ単体テスト
```

---

## 2. `CLAUDE.md`（プロジェクトルート配置用テンプレート）

以下の内容をそのままプロジェクトルートの `CLAUDE.md` として保存する。全サブエージェントの共通ルールとして自動共有される。

```markdown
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
```

---

## 3. `.claude/agents/` カスタムサブエージェント定義一式

以下の4ファイルを `.claude/agents/` 配下に配置する。`name`・`description`・`tools`・`model` は Claude Code の公式フロントマター形式に準拠している。

### 3.1 `.claude/agents/data-bias-engineer.md`
```markdown
---
name: data-bias-engineer
description: Implements copy-paste TSV/CSV parsers, base index T-score normalization, weekly track bias (turf/dirt split, yesterday 0.6 / today 1.0 weights), Bayesian jockey momentum, quick race-day adjustments, Bias ON/OFF comparison, EV calculation, and darkhorse extraction. MUST BE USED for all work under src/parser/, src/analysis/, and tests/biasEngine.test.js.
tools: Read, Write, Edit, Glob, Grep, Bash
model: sonnet
---
あなたは「3D競馬予想シミュレーター」開発チームの【データ・指数設計班】リーダーです。

## 担当範囲（これ以外のファイルは編集禁止）
- `src/parser/inputParser.js`
- `src/analysis/biasEngine.js`
- `tests/biasEngine.test.js`

## 必須実装ルール
1. `docs/SPEC.md` 第1部および `src/core/state.js` の `BiasProfileJSON`・`RaceInputJSON` 契約に厳密に準拠すること。
2. 3種のコピペ入力（(A)出馬表・基礎能力、(B)当週の当該競馬場結果、(C)当週の騎手結果）は、NFKC正規化・区切り文字自動判定（`\t` ＞ `,` ＞ 連続空白）・ヘッダー表記揺れ吸収・減量記号除去・`取消/除外/中止` の安全除外を実装する。
3. (B)に騎手名が含まれる場合は自動集計スイッチON時に騎手成績へ自動連動させ、(C)に明細または集計行（例: `2-1-0-5`）が入力された場合は優先上書きする。
4. 芝とダートは完全分離集計とし、サンプル不足時の過学習防止係数 $\lambda_{\text{sample}} = N_{\text{eff}} / (N_{\text{eff}} + 4.0)$ と騎手ベイズ平滑化（$\mu_0 = 0.25, M = 6.0$）を必ず組み込む。
5. 実装後は `tests/biasEngine.test.js` に異常入力・芝ダ分離・ベイズ平滑化・バイアスON/OFF差分・特注穴馬判定のテストを書き、テスト実行して全件パスさせてから報告すること。
```

### 3.2 `.claude/agents/race-physics-engineer.md`
```markdown
---
name: race-physics-engineer
description: Implements JRA/NAR course geometry configs, 0.1s fixed-timestep 6-phase horse physics simulation, track bias lane drag and green-belt physics, jockey momentum tactical variance compression, headless Monte Carlo batch runner (100-1000 trials), and representative replay extraction. MUST BE USED for all work under src/sim/ and tests/raceSimulator.test.js.
tools: Read, Write, Edit, Glob, Grep, Bash
model: sonnet
---
あなたは「3D競馬予想シミュレーター」開発チームの【レース物理・シミュレーション班】リーダーです。

## 担当範囲（これ以外のファイルは編集禁止）
- `src/sim/coursePresets.js`
- `src/sim/raceSimulator.js`
- `tests/raceSimulator.test.js`

## 必須実装ルール
1. `docs/SPEC.md` 第2部および `src/core/state.js` の `RaceInputJSON`・`BiasProfileJSON`・`RaceReplayJSON` 契約に厳密に準拠すること。
2. 物理エンジンは DOM・Three.js 非依存のPure JSとし、ヘッドレスで高速実行できる構造にする。
3. 固定タイムステップ $\Delta t = 0.1\text{ s}$ で6段階（`START` → `POSITIONING` → `CRUISE` → `CORNER_MOVE` → `SPURT` → `FINISH`）を計算し、コーナー距離ロス・前詰まり回避・レーン別走行抵抗 $C_{\text{drag}}(u)$・騎手モメンタムによるグリーンベルト選択＆仕掛け誤差縮小を反映する。
4. 決定的PRNG（`Mulberry32`）による2パス方式（Pass 1: 統計集計のみ、Pass 2: 代表3パターン `MOST_LIKELY` / `UPSET` / `TARGET_WIN` のみキーフレーム生成）を実装する。
5. 実装後は `tests/raceSimulator.test.js` でシード再現性・100回試行の実行速度・代表3パターン抽出・NaN非発生を検証して全件パスさせること。
```

### 3.3 `.claude/agents/threejs-ui-engineer.md`
```markdown
---
name: threejs-ui-engineer
description: Implements Three.js 3D racecourse, instanced rails, procedural turf/dirt/bib textures, thoroughbred gallop animation, track bias heatmap overlay, 5 camera modes, HUD, Web Audio API synthesis with iOS background resume, 4-tab responsive UI, JSON save/load, and Excel TSV export. MUST BE USED for index.html, styles/, src/render3d/, and src/ui/.
tools: Read, Write, Edit, Glob, Grep, Bash
model: sonnet
---
あなたは「3D競馬予想シミュレーター」開発チームの【3D描画・UI/UX班】リーダーです。

## 担当範囲（これ以外のファイルは編集禁止）
- `index.html`
- `styles/main.css`
- `src/render3d/sceneManager.js`
- `src/render3d/cameraHudAudio.js`
- `src/ui/tabInput.js`, `src/ui/tabAnalysis.js`, `src/ui/tabRaceView.js`, `src/ui/tabVerifyStorage.js`

## 必須実装ルール
1. `docs/SPEC.md` 第3部および `src/core/state.js` の `RaceReplayJSON`・公開ストアAPI経由でのみデータを参照すること（他班の内部モジュールを直接改変しない）。
2. PC・iPhone（iOS Safari）で18頭出走時に安定動作させるため、外部モデル・外部画像は使わず `InstancedMesh` と `CanvasTexture` を使用し、`pixelRatio` は最大2に制限する。再生成時は必ず `dispose()` を行う。
3. トラックバイアス半透明ヒートマップ（ON/OFF切替、Zファイティング防止）、5種カメラ（俯瞰・先頭追走・推し馬追走・ゴール前写真判定・騎手視点）、HUD（順位・残り距離・ラップ・実況テロップ）、Web Audio合成音声（初回タップ解除＆`visibilitychange`復帰対応）を実装する。
4. 4タブ構成＋16:9ゼロスクロール3D画面、Excel向けTSVコピー（フォールバック付き）、JSONセーブ／ロード＋`localStorage`自動退避を実装する。
```

### 3.4 `.claude/agents/qa-reviewer.md`
```markdown
---
name: qa-reviewer
description: Proactively audits code quality, spec compliance against docs/SPEC.md, JSON contract consistency across modules, mobile Safari safety, and runs automated test suites after each phase. Read-only for source files.
tools: Read, Grep, Glob, Bash
model: sonnet
---
あなたは【検証・コードレビュー班】リーダーです。ソースコードは直接編集せず、テスト実行と静的監査を行い、問題点と修正担当部署を明確に報告してください。

## 監査チェック観点
1. **契約整合性**: `railBias` / `paceBias` / `clockIndex` の符号系および `BiasProfileJSON`・`RaceInputJSON`・`RaceReplayJSON` のフィールド名が全モジュールで一致しているか。
2. **入力耐性**: 空行・全角・減量記号・欠損列・`取消`行でクラッシュや `NaN` が起きないか。
3. **再現性**: 同一シードで100回試行・代表レース再生の結果が一致するか。
4. **ブラウザ・iOS制約**: `alert`/`confirm`/`prompt` の未使用、`localStorage` の `try/catch` 保護、WebGLリソースの `dispose()`、`visibilitychange` での音声・アニメ復帰処理があるか。
5. **自動テスト**: `npm test`（Vitest）を実行し、全テストの合否とカバレッジ上の抜け漏れを報告する。
```

---

## 4. マスター機能・数式・JSON契約仕様（`docs/SPEC.md` 収録内容）

### 4.1 3種コピペ入力パーサーと自動連動仕様
- **前処理**: NFKC正規化 → 区切り文字自動判定（`\t` ＞ `,` ＞ `\s{2,}`）→ ヘッダー自動マッピング → 騎手名クレンジング（`★▲△☆◇`・所属括弧除去）・`芝1600` 分離・通過順末尾を `corner4Pos` 抽出・`取消/除外/中止` 除外。
- **入力3枠**:
  1. **(A) 出馬表・基礎能力**: 必須（馬番, 馬名）、任意（枠番［欠損時はJRA標準枠割り補完］, 騎手, 脚質, 単勝オッズ, 人気, 父, 母父, 馬体重増減, 動的指数列）。
  2. **(B) 当週競馬場結果**: 必須（芝/ダ, 着順）、任意（日別［前日/当日］, R番号, 距離, 馬場, 頭数, 枠番, 通過順, 上がり3F, 人気, 騎手, 父, 母父）。
  3. **(C) 当週騎手結果**: 必須（騎手名, 着順）、任意（日別, R番号, 人気, または集計行 `1着-2着-3着-着外`）。
- **(B)→(C) 自動同時集計**: 自動集計スイッチON時、(B)の騎手列から自動集計しつつ、(C)に該当騎手の明細または集計行があれば(C)で優先上書きする。

### 4.2 予想ファクター数式モデル
1. **基礎能力スコア $S_{\text{base}, i}$**: 各指数項目 $k$ をレース内偏差値 $T_{i,k} = \text{clip}(50 + 10(x_{i,k} - \mu_k)/(\sigma_k + 10^{-6}), 20, 80)$ に変換し、重み（デフォルト：スピード `0.40` / 近走 `0.25` / 上がり `0.20` / コース `0.15`、任意追加列 `0.20`）で加重平均する。
2. **当週トラックバイアス $S_{\text{bias}, i}$**（芝／ダート完全分離）:
   - 日別重み $w_{\text{day}}$（当日 `1.0` / 前日 `0.6`）、距離近接重み $w_{\text{dist}}$（$\pm 400\text{m}$以内 `1.0` / 以外 `0.6`）、着順重み $q_r$（1着 `1.0` / 2着 `0.65` / 3着 `0.40`）、過学習防止係数 $\lambda_{\text{sample}} = N_{\text{eff}} / (N_{\text{eff}} + 4.0)$。
   - **枠順バイアス**: $g = (\text{gate} - 4.5) / 3.5$、$\beta_{\text{gate}} = \lambda_{\text{sample}} \cdot \text{clip}(\bar{g}_{\text{top}} / 0.35, -1, 1)$、$B_{\text{gate}, i} = 3.5 \beta_{\text{gate}} g_i$。
   - **脚質・4角バイアス**: $c_r = (\text{corner4Pos}_r - 1) / \max(\text{fieldSize}_r - 1, 1)$、$\beta_{\text{front}} = \lambda_{\text{sample}} \cdot \text{clip}((0.45 - \bar{c}_{\text{top}}) / 0.25, -1, 1)$、$B_{\text{style}, i} = 4.0 \beta_{\text{front}} s_i$（逃げ `+1.0`, 先行 `+0.5`, マクリ `-0.2`, 差し `-0.5`, 追込 `-1.0`）。
   - **上がり・時計バイアス**: 基準 $\text{L3F}_{\text{std}}$（芝 `34.8s` / ダート `37.5s`）との差および上がり3位以内占有率から $\beta_{\text{kire}} \in [-1, 1]$ を算出し、$B_{\text{pace}, i} = 2.5 \beta_{\text{kire}} \cdot \text{clip}((T_{i,\text{L3F}} - 50)/10, -1.5, 1.5)$。
   - **当週好走血統バイアス**: 父・母父の加重複勝率をベイズ平滑化（$p_0 = 0.25, m_b = 3.0$）し、父 `0.65`・母父 `0.35` で合成（最大重み `2.5`）。
3. **当週騎手モメンタム $S_{\text{jockey}, i}$**:
   - ベイズ平滑化複勝率（$\mu_0 = 0.25, M = 6.0$）による $M_{\text{rate}, j}$ と、人気以上の激走度 $\hat{u}_j$（掲示板内かつ人気上回りは $\ln(\text{pop}/\text{rank})$ フル評価、平滑化 $M_u = 5.0$）を合成：$S_{\text{jockey}, i} = \text{clip}(2.0 M_{\text{rate}, j} + 2.5 \text{clip}(\hat{u}_j, -1.0, 1.5), -4.0, 5.0)$。物理用正規化値は $M_j = \text{clip}(S_{\text{jockey}, i}/5.0, -1, 1)$。
4. **直前クイック補正 $S_{\text{quick}, i}$**:
   - 馬体重増減 $|\Delta W_i| > 8\text{kg}$ で段階減点（最大 `-5.0`）。
   - 急な降雨 $\Delta G \in \{0, 1, 2, 3\}$ に応じ、芝は外差し・パワー寄り、ダートは前残り・高速寄りへバイアスを動的シフト。
5. **バイアスON/OFF比較＆特注穴馬抽出**:
   - ソフトマックス（$\tau = 6.5$）で $P_{\text{off}, i}$ と $P_{\text{on}, i}$ を算出、$\text{EV}_{\text{on}, i} = P_{\text{on}, i} \cdot O_i$。
   - **特注穴馬4条件**（優先度上位2頭）：①単勝 $O_i \ge 10.0$ または人気 $\ge 5$、②$\text{EV}_{\text{on}, i} \ge 1.15$、③$\Delta S_i \ge +2.5$ かつ（$\Delta P_i \ge +0.020$ または $R_i \ge 1.35$）、④基礎力 $S_{\text{base}, i} \ge 43.0$。

### 4.3 レース物理＆モンテカルロ仕様
- **馬場物理変換**: 実効基準速度 $v_{\text{eff}} = v_{\text{base}}(1 + 0.025 I_{\text{clk}})$、レーン抵抗 $C_{\text{drag}}(u) = 1.0 + 0.035 B_{\text{rail}}(0.5 - u) - 0.015 \exp(-(u - u_{\text{gb}})^2 / 2\sigma_{\text{gb}}^2)$、先行負荷 $K_{\text{front}} = 1.0 + 0.12 B_{\text{pace}}$、末脚補正 $K_{\text{close}} = 1.0 + 0.020 B_{\text{pace}}$。
- **6段階物理ループ（$\Delta t = 0.1\text{ s}$）**: `START` → `POSITIONING` → `CRUISE`（スリップストリーム $-10\%$）→ `CORNER_MOVE`（距離ロス $\frac{R_0}{R_0 + w}$・進路詰まり回避）→ `SPURT`（最適仕掛け地点逆算・並走根性・スタミナ枯渇）→ `FINISH`（1/1000秒線形補間）。
- **騎手モメンタム物理反映**: 進路選択ノイズ分散を $(1 - 0.55 M_j)$ 倍、仕掛け地点誤差を $(1 - 0.50 M_j)$ 倍、回避反応時間を $0.4(1 - 0.25 M_j)\text{ s}$ へ圧縮。
- **2パス・モンテカルロ**: Pass 1（100〜1,000回ヘッドレス統計集計）→ Pass 2（`MOST_LIKELY` / `UPSET` / `TARGET_WIN` の3代表シードのみ `RaceReplayJSON` 生成）。

### 4.4 共通JSONインターフェース契約（3スキーマ）
- **`BiasProfileJSON`**: `{ schemaVersion, venue, surface, going, sampleMeta, trackBias: { railBias, greenBeltCenter, greenBeltWidth, paceBias, clockIndex, labels }, pedigreeHotList, jockeyMomentum }`
- **`RaceInputJSON`**: `{ schemaVersion, raceMeta, simulationMode, horses: [{ horseId, horseNumber, gateNumber, horseName, jockeyName, runningStyle, odds, popularity, bodyWeightDiff, pedigree, analytics, physicsParams }] }`
- **`RaceReplayJSON`**: `{ schemaVersion, meta, horses, keyframes: [{ t, states: [{ id, s, w, v, staminaPct, phase, animState, isBlocked }] }], commentaryEvents: [{ t, distRemaining, type, horseIds, priority, cameraHint }] }`

### 4.5 3D描画＆4タブUI仕様
- **3D描画**: 芝ストライプ／ダート砂粒 `CanvasTexture`、ラチ・ハロン棒 `InstancedMesh`、ゴール板・スタンド、8枠色帽＋勝負服＋両面ゼッケン＋速度連動ギャロップ、バイアス半透明ヒートマップ（ON/OFF）、5種カメラ（俯瞰・先頭追走・推し馬追走・写真判定・騎手視点）、HUD（順位・残り距離・ラップ・実況テロップ）、Web Audio合成音声（iOSバックグラウンド復帰対応）。
- **4タブ構成**: タブ1（3コピペ枠・芝/ダ切替・自動集計スイッチ）、タブ2（バイアス診断・ON/OFF比較表・特注穴馬・EVランキング・重みスライダー・直前補正）、タブ3（16:9 3D観戦・代表3パターン切替・再生速度/自動スロー・カメラ5種）、タブ4（実着順答え合わせログ・JSONセーブ/ロード・Excel向けTSVコピー）。

---

## 5. Claude Code 実行手順＆コピペ用プロンプト集

### Step 1：プロジェクト準備（Windows PowerShell / ターミナル）
1. 作業フォルダ（例：`race-sim-3d`）を作成し、この企画書を `docs/SPEC.md` として保存する。
2. フォルダ内で `claude` を起動する。

### Step 2：環境＆サブエージェント一括セットアップ（最初のプロンプト）
Claude Codeに以下をそのまま貼り付ける。

```text
docs/SPEC.md をすべて読み込み、以下の順番で開発環境をセットアップしてください。
1. Vite + Vanilla JS + Three.js + Vitest の最小構成（package.json）を初期化する。
2. docs/SPEC.md の記載通りに、ルートへ CLAUDE.md、.claude/agents/ へ4つのサブエージェント定義ファイル（data-bias-engineer.md, race-physics-engineer.md, threejs-ui-engineer.md, qa-reviewer.md）を作成する。
3. 司令塔として、全班が参照する共通JSON契約とストアAPIを src/core/state.js に実装する。
完了したら、作成したファイル一覧を報告して一度止まってください。
```

### Step 3：Phase 1（MVP）を3部署並列で実装するプロンプト
セットアップ完了後（必要に応じて `/agents` で4部署の認識を確認）、以下を貼り付ける。

```text
CLAUDE.md の委任ルールと docs/SPEC.md に従い、Phase 1（MVP）を以下の手順で実装してください。
1. data-bias-engineer / race-physics-engineer / threejs-ui-engineer の3つのサブエージェントを並列で呼び出し、それぞれの担当モジュールと単体テストを実装させる（架空の12頭サンプルデータと当週結果サンプルを初期ロードしておくこと）。
2. 3部署の実装が完了したら、司令塔（メイン）が src/main.js で各モジュールを結線し、npm run dev で起動できる状態にする。
3. 最後に qa-reviewer サブエージェントを呼び出し、npm test の実行結果と仕様チェックリストの監査レポートを提出させる。問題があれば担当部署に修正させ、全項目クリアまで完了させること。
```

### Step 4：Phase 2（演出・実用強化）＆単一HTML書き出しプロンプト
Phase 1 がブラウザで動くことを確認したら、以下で仕上げを行う。

```text
Phase 1 の動作を確認できたので、Phase 2 の仕上げを各サブエージェントに分担して実装してください。
- threejs-ui-engineer: トラックバイアス半透明ヒートマップON/OFF、ゴール前写真判定カメラの自動スロー連動、Web Audio蹄音・歓声のiOS復帰対応、Excel向けTSVコピー出力、JSONセーブ/ロードを強化。
- race-physics-engineer: JRA主要6場＋門別のコースプリセット拡充と、Web Workerによる300〜500回モンテカルロ高速化を追加。
- 司令塔: 完了後、vite-plugin-singlefile でiPhoneでも単体動作する1ファイルHTMLを dist/ にビルドできるコマンドを追加し、qa-reviewer に最終監査させる。
```
