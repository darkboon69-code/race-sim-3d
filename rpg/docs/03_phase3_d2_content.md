# Phase 3: d2の10階層・敵・3D・新ギミック

## 3-A 定義
- `D2_FLOOR_DEFS`(10層)、ENEMY_TEMPLATESにd2敵（雑魚・中ボス・フロアボス・裏ボス・B5中間大ボス・B10マスター・超裏ボス クロノス）、`FLOOR_ENCOUNTER_WEIGHTS` d2版、d2用`BASE_EQUIPS_BY_FLOOR`/装備名テーブル、d2用ミミック。数値は 00_spec_common の難易度表。
- 敵画像は既存ASSET_URLS流用＋CSSフィルタ or makeSvgDataUrl。Base64追加禁止。
- 3D: theme文字列 `d2_ice,d2_lib,d2_crystal,d2_star,d2_abyss` 等で壁色調・霧・発光・粒子を切替（WebGL2 PS3Renderer と draw3DLegacy 2D の両方、PS4/PS3/PS2画質）。`getFloorTex` / buildFloorTextures にd2テーマ。BGMは階層表の既存キー。

## 3-B 氷結障壁（ブレイク）
- 対象: d2の中ボス/フロアボス/マスター/超裏ボス。`ENEMY_TEMPLATES.barrierMax: 2|3|4`。
- 戦闘: `battleEnemy.barrier=tpl.barrierMax||0; brokenTurns=0; phase2Triggered=false`。
- barrier>0 の間は被ダメ×0.75、HPバー付近に `🛡障壁 ×N` バッジ。
- プレイヤー/仲間の攻撃が WEAK または CRITICAL なら barrier-1。0到達で「BREAK!! 氷結障壁を粉砕！」カットイン、`brokenTurns=1`。
- brokenTurns>0 は被ダメ×1.5、次の敵ターンは行動を完全スキップ、ターン終了時に0へ。
- B5中間大ボス・B10マスター・超裏ボスはHP50%以下になった最初のターン終了時に `phase2Triggered=true`、セリフカットイン＋ `Math.max(2,barrierMax-1)` 枚再展開。

## 3-C 新セル
既存: 0通路 1壁 2木扉 3下り階段 4上り階段 5回復の泉 6重鉄扉 7脱出装置 8帰還陣。
- **9 古代の魔力石碑**: d2各階1か所（行き止まり/通路脇）。調べると初回のみ2〜3コマ会話、階層に応じて1つ発動＋寒波Lv.1リセット: ①生存全員SP30%回復 ②現フロア全宝箱をミニマップ開示 ③現フロアボス弱点属性を1つ`knownAffinities`へ開示。
- **10 極寒の氷床**: d2のB6F〜B10Fに3〜5マス（金宝箱・呪い宝箱手前など）。踏むと冷気フラッシュ＆SE、生存全員が最大HPの5%ダメ（最低1、HP1未満にならない）。ミニマップは氷青。
- 3D/2D描画・ミニマップ・移動判定・BFS到達可能性への対応。

## 3-D 寒波レベル（currentDungeonId==='d2' のみ。d1は非表示・無効）
- 出撃時・フロア移動直後 `coldLevel=1, coldSteps=0`。18歩でLv2(吹雪)、36歩でLv3(極寒)、ログ通知。石碑(9)起動または回復の泉(5)でリセット。
| Lv | HUD | 敵ATK | 獲得EXP | ドロップ補正 |
|---|---|---|---|---|
| 1 | ❄静寂 | ×1.00 | ×1.00 | 標準 |
| 2 | 🌨吹雪 | ×1.06 | ×1.12 | 装備+10% / 結晶+15% |
| 3 | 🧊極寒 | ×1.12 | ×1.25 | 装備+20% / 結晶+30% |
- coldLevel/coldSteps はセーブ・ロードで復元。

## 3-E 敵ドロップ（結晶）
ice_crystal: 雑魚35%で1個、中ボス/ボス確定2〜4個、裏ボス確定5個、d2宝箱。
