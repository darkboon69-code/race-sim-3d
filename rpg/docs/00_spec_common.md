# 共通仕様・制約（全フェーズ共通）

## 絶対条件
1. 非破壊・互換性厳守: 既存HTML/CSS/JS・UI・セーブ互換（`SAVE_KEY='dungeon_rpg_tavern_v2'`, `SAVE_SLOTS_KEY='dungeon_rpg_save_slots_v1'`, 引き継ぎコード `DRPG1:`）・埋め込み音声Base64を維持。d1「古びた地下道」(B1F〜B5F・探索/戦闘/ボス/超裏ボス/踏破イベント/音声/3D)を一切壊さない。
2. 単一HTML完結: 外部ファイル・外部ライブラリ・ビルド工程なし。新敵/新ギミック画像は既存 `ASSET_URLS` 流用＋CSSフィルタ(hue-rotate/brightness/saturate)または軽量SVG(`makeSvgDataUrl`)。
3. 着手前に読むシンボル: FLOOR_DEFS, FLOOR_TEX, ENEMY_TEMPLATES, FLOOR_ENCOUNTER_WEIGHTS, BASE_EQUIPS_BY_FLOOR, state, generateRandomFloorDef, initFloors, checkSecretBossSpawn, openChest, doInteract, PS3DungeonRenderer, draw3DLegacy, buildFloorTextures, renderTavern, departToDungeon, returnToBase, getDungeonGachaProgress, generateEquipment, startCustomEvent, FLOOR_CLEAR_EVENTS, buildSavePayload, applySaveDataToState, restoreFromSavePayload。
4. 報告: 変更箇所一覧と既存セーブ互換性への影響を箇条書きで報告。

## 新ダンジョン基本仕様
- ID `d2`（既存=`d1`）／表示名「蒼氷の古代神殿（ダンジョン難易度：2）」／B1F〜B10F。
- 解放: d1 B5Fマスターボス `chaos_behemoth` 撃破報酬の `iron_key_sealed`（封鎖区の古鉄鍵）を酒場の封印解除UIで入力。
- 装備: 探索中は `generateEquipment` に `dungeonTierOverride: 2`（ilv +10）。
- 制覇報酬: B10Fマスターボス撃破で `state.clearedDungeonTiers[2]=true`、キーアイテム `crystal_seal_key`（永劫氷域の星鍵）、称号「蒼氷の制覇者」。

## 階層構成（B1F〜B10F）
| 階 | サブタイトル | 3Dテーマ | BGM(既存流用) | フロアボス / 中ボス / 裏ボス | 節目イベント |
|---|---|---|---|---|---|
| B1F | 氷結の玄関回廊 | 氷青石壁・淡い冷気霧・雪片 | dungeon_b2 | フロストガーディアン / 氷牙ウルフ / 氷結の魔導卿 | B1F踏破(鍛冶強化案内) |
| B2F | 凍結書庫 | 蒼銀石壁・青白い発光紋 | dungeon_b1 | アイスゴーレム / 凍てつく司書 / 蒼銀の魔龍 | 石碑ミニ |
| B3F | 氷柱の回廊 | 深青氷壁・濃霧 | dungeon_b2 | ブリザードワイバーン / 氷槍の騎士 / 吹雪の妖精王 | B3F踏破(障壁ブレイク指南) |
| B4F | 結晶回廊 | 紫蒼クリスタル壁・強ブルーム | dungeon_b34 | クリスタルマンティス / 晶鎧の重騎士 / 晶域の女王 | 石碑ミニ |
| B5F | 凍れる大聖堂 | 白金×氷青壁(中間関門) | dungeon_b34 | 中間大ボス:白銀の聖騎士ヴァルキリー / 聖堂の番人 / 堕天の聖女 | B5F中間踏破(後半解禁) |
| B6F | 極寒の裂け目 | 濃紺×氷裂壁(極寒氷床登場) | dungeon_b34 | フロストジャイアント / 氷獄の処刑人 / 氷河の巨獣 | 氷床警告ミニ |
| B7F | 星辰の観測塔 | 金×濃紺古代壁・星屑粒子 | dungeon_b34 | アストラルメイジ / 星鎧のデュラハン / 星喰いの魔眼 | B7F踏破(神殿の真実) |
| B8F | 蒼炎の祭壇 | 青白い炎脈壁・蒼炎粒子 | dungeon_b5 | 蒼炎のイフリート / 蒼炎の魔将 / 蒼炎龍バハムート | 石碑ミニ |
| B9F | 永劫の回廊 | 漆黒×氷青の混沌壁 | dungeon_b5 | タイムキーパー / 虚氷の審判者 / 終焉の死神卿 | B9F決戦前夜 |
| B10F | 永劫の玉座 | 漆黒×氷青＋激しい吹雪 | dungeon_b5 | マスター:氷帝アブソリュートゼロ／超裏ボス:星界の古龍クロノス | B10F制覇(星鍵＆称号) |
（裏ボスは各階100%出現）

## 難易度目安（d1 B5F: 雑魚HP215-260/ATK42-47、chaos_behemoth HP780/ATK60/DEF26 の直後から段階的に上昇）
| 層帯 | 雑魚HP | 雑魚ATK/DEF | 中ボスHP/ATK | フロアボスHP/ATK/DEF | 障壁(ボス) |
|---|---|---|---|---|---|
| B1-2 | 320-390 | 52-58/24-28 | 680-760/64 | 920-1050/68/30 | 2 |
| B3-4 | 410-480 | 60-66/28-31 | 820-920/70 | 1120-1250/74/32 | 2 |
| B5 | 500-540 | 68-72/32 | 1020/75 | 1420/78/34 | 3 |
| B6-8 | 560-680 | 74-82/33-36 | 1150-1350/82 | 1500-1680/84/36 | 3 |
| B9 | 700-750 | 84-86/37 | 1450/86 | 1720/86/37 | 3 |
| B10 | 760-820 | 86-90/38 | 1550/90 | マスター1850/88/38、超裏ボス2900/105/44 | 4 / 4 |

## セーブ後方互換スキーマ（§7原文が空だったため、§6から導出）
d1既存フィールドは名称・型とも不変。追加フィールド（欠落時は初期値補完、エラー禁止）:
`currentDungeonId('d1')`, `unlockedDungeons({d1:true,d2:false})`, `dungeonProgress`（ダンジョン別floor100Cleared/masterBossDefeated等）, `coldLevel(1)`, `coldSteps(0)`, `materials({ice_crystal:0})`, `claimedDungeonEvents([])`, `pendingDungeonEvents([])`, `titles([])`, `clearedDungeonTiers`, `maxReachedDungeonTier`, 装備 `enhanceLv`(未定義=0)。dungeonState に `dungeonId, coldLevel, coldSteps`。
