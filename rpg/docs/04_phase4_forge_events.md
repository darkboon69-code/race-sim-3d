# Phase 4: 鍛冶強化・装備分解・節目イベント

## 酒場「🔨 鍛冶強化」
- `unlockedDungeons.d2===true` で「ショップ」タブのサブタブ（購入/売却）に追加。
- 素材: `state.materials.ice_crystal`（蒼氷の結晶）。入手: d2敵撃破 / d2宝箱 / 「不要装備を分解して結晶化」。
- 分解: Common1 / Uncommon1 / Rare2 / Epic3 / Legendary5。
- 強化対象: 主人公・パーティ・バッグ内の武器/防具/装飾品(`slot!=='bag'`)。`enhanceLv` 0〜5（未定義=0）。
- 効果: 1段階ごと現在ステータス(atk,def,hp,sp のうち1以上)を約+10%(最低+1)。表示名に `(+1)`〜`(+5)`。`getEquipSellPrice` も段階加算。セーブ保持。
- コスト: +1 結晶1/150G、+2 2/300G、+3 3/500G、+4 5/800G、+5 8/1200G。

## 節目踏破イベント（達成時 `pendingDungeonEvents` に積み、拠点帰還時に自動再生。recordsタブで回想可。`claimedDungeonEvents` で重複付与防止）
| ID | 契機 | タイトル | 報酬 |
|---|---|---|---|
| d2_f1 | B1F踏破 | 氷結の洗礼と蒼氷の結晶 | ice_crystal×3, energy_sake×2 |
| d2_f3 | B3F踏破 | 障壁を砕く一撃 | thunder_seal×2, crimson_bomb×2 |
| d2_f5 | B5F中間大ボス撃破 | 凍れる大聖堂を越えて | return_stone×2, elixir_miracle×2, ice_crystal×5 |
| d2_f7 | B7F踏破 | 星辰の観測塔に遺された記録 | accompany×1, elixir_miracle×2 |
| d2_f9 | B9F踏破 | 永劫の玉座・決戦前夜 | accompany×1, elixir_miracle×3, ice_crystal×8 |
| d2_f10 | B10Fマスター撃破 | 蒼氷の制覇者、新たな星鍵を手に | キーアイテム crystal_seal_key、称号「蒼氷の制覇者」、専用Epic/Legendaryアクセ「蒼氷神殿の星冠」、accompany×2。超裏ボス『星界の古龍クロノス』の噂解禁 |
- 既存 FLOOR_CLEAR_EVENTS / startCustomEvent の流儀（マスター・常連客・主人公の掛け合い）を踏襲。
- 全10層100%踏破＋マスター撃破で超裏ボス出現、撃破で `clearedDungeonTiers[2]=true`。
