# Phase 1: DUNGEON_DEFS導入・5層固定の動的化・セーブ後方互換
目標: d1の挙動を一切変えず、d2を受け入れられる構造にする。

## 改修マップ（現行行番号は symbol-map 参照）
| 対象 | 問題 | 改修 |
|---|---|---|
| FLOOR_DEFS | 5要素配列 | `DUNGEON_DEFS={d1:{name:'古びた地下道',tier:1,floors:FLOOR_DEFS}, d2:{name:'蒼氷の古代神殿',tier:2,floors:D2_FLOOR_DEFS}}` 新設。`getActiveDungeonDef()` / `getActiveFloorDefs()` 経由で参照 |
| initFloors | `FLOOR_DEFS.map` | `getActiveFloorDefs().map`。d1=5層, d2=10層 |
| generateRandomFloorDef | `FLOOR_DEFS[floorIdx]`、5要素ボス配列 | `dungeonId` を受け取り d1/d2 別にフロア定義・雑魚プール・中ボス・フロアボス・裏ボスを参照。（d2のセル9/10配置は Phase 3。スタート〜階段のBFS到達可能性は維持） |
| buildSavePayload | `floors.length===5` | `>0`。dungeonState に dungeonId, coldLevel, coldSteps |
| restoreFromSavePayload | `floors.length===5` / `Math.min(4,ds.floorIdx)` / ログ直書き | `>0`、上限 `ds.floors.length-1`、`dungeonId=ds.dungeonId||'d1'`、動的ダンジョン名 |
| applySaveDataToState | d1のみ復元 | d1完全維持＋currentDungeonId, unlockedDungeons, dungeonProgress, coldLevel, coldSteps, materials, claimedDungeonEvents, pendingDungeonEvents, titles をデフォルト付きで安全復元 |
| checkSecretBossSpawn | `flIdx<5` / `flIdx===4` / `state.floor100Cleared` | `getCurrentProgress()` 経由で現ダンジョンの floor100Cleared(長さ5/10)・masterBossDefeated を参照。最終層 `flIdx===floorCount-1` |
| PS3DungeonRenderer | `floorIdx===4`、キャッシュキー `${floorIdx}_${gfx}` | キー `${dungeonId}_${floorIdx}_${gfx}`（Phase3でテーマ追加） |
| draw3DLegacy | `FLOOR_TEX[floorIdx]` | `getFloorTex(dungeonId,floorIdx)`（未定義にならない） |
| openChest | mimicByFloor長さ5、`Math.min(4,floorIdx)` | ダンジョン別ミミック選択 |
| generateEquipment | tierBonus未指定0、`Math.min(4,floorLv-1)` | 未指定時は現ダンジョンtier反映 |
| doInteract/departToDungeon/returnToBase | 「古びた地下道」「石造りの地下迷宮」直書き、上り階段 floorIdx=0固定 | 動的名称参照。上り階段は `Math.max(0,floorIdx-1)` |

## 完了条件
- d2定義が空（暫定）でもd1が従来通り動く。旧セーブがエラーなくロード。
- `grep -n "\\b4\\b\\|=== 5\\|< 5"` 等で5層固定の残存を点検。

## 実装結果（完了）
- 追加: `D2_FLOOR_DEFS`(10層メタ), `DUNGEON_DEFS`(d1/d2, ボスリスト付き), `getActiveDungeonDef/getActiveFloorDefs/getDungeonFloorCount/getCurrentProgress/getFloorTex/visualFloorIdx/isLastFloorOf`。
- `getCurrentProgress()`: d1は`state`自身(既存トップレベル項目を維持)、d2は`state.dungeonProgress.d2`。
- d2の敵・ボス・テクスチャは **Phase 3まで d1資産を暫定参照**（`D2_TEX_MAP`、`DUNGEON_DEFS.d2.*Bosses`にTODO）。d2は酒場UIが無いためPhase 2まで到達不可。
- 5層固定の置換: initFloors / generateRandomFloorDef(dungeonId) / buildSavePayload / applySaveDataToState / restoreFromSavePayload / checkSecretBossSpawn / renderer cache key / draw3DLegacy / openChest / generateEquipment(未指定時にtier反映, explore中のみ) / 階段(上りは直上階, d1踏破イベントはd1のみ) / departToDungeon / HUD・ログ・確認文言。
- d2のマスター/超裏ボス撃破処理(`beatMaster`等)は `isD1Run` で現状d1限定（Phase 3で追加）。
- 検証: node構文OK、Playwrightでd1(5層)/d2(10層)生成、全階層の描画スモーク、d2 B7F保存→復元(寒波Lv/座標)、d2欠落の旧形式セーブ復元でコンソールエラー0。
