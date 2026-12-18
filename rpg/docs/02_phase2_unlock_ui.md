# Phase 2: 酒場2ダンジョン化・キーアイテム入力解放・d2_unlockイベント

## 酒場 depart タブ（renderTavern, `state.tavernTab==='depart'`）
- 既存「古びた地下道（難易度：1）」カードの下に「蒼氷の古代神殿（難易度：2）」カード追加。
- 未解放(`!state.unlockedDungeons.d2`): ロック表示＋ボタン「🔑 キーアイテムを入力して封印を解く」。
- 解放済: d1(B1F〜B5F)とd2(B1F〜B10F、5列×2行の折り返しグリッド)それぞれ個別の到達階層・出撃ボタン。押下で `state.currentDungeonId` を 'd1'/'d2' に切替えて `departToDungeon()`。階層ボタンは `getActiveDungeonDef().floors.length` から動的生成。

## 封印解除モーダル
1. 説明: 「難易度1の最深部で手に入れたキーアイテムの名前を入力するか、所持キーアイテムから選択して封印を解いてください。」
2. `<input id="unlockKeyInput" type="text" placeholder="キーアイテム名を入力..." />`
3. 所持 `state.player.keyItems` をチップボタン表示、タップで入力欄へ自動入力。
4. 「封印を解く」/「キャンセル」。※alert/confirm/prompt禁止（既存モーダル方式）。

## 判定
1. 入力を `trim()`。
2. `keyItems` に `id==='iron_key_sealed'` があるか。
3. 所持あり かつ 入力==='封鎖区の古鉄鍵': `unlockedDungeons.d2=true`, `maxReachedDungeonTier=Math.max(maxReachedDungeonTier||1,2)`, `saveGame()`。キーは消費しない。モーダルを閉じ `d2_unlock` を `startCustomEvent` で再生。
4. 未所持(名前一致含む): `sound.seResist()`＋「名前だけ知ってても扉は開かねえぞ！古びた地下道B5Fのマスターボスから『封鎖区の古鉄鍵』の現物を奪ってこい！」
5. 所持あり名称不一致: 「その名前では封印が反応しないようだ……所持しているキーアイテム名を確認しよう。」

## d2_unlock イベント「古鉄鍵が導く蒼氷の門」
酒場地下の封印扉に鍵を差す演出、冷気噴出、マスターが神殿と鍛冶強化を説明（酒場の掛け合いスタイル踏襲）。報酬: hi_potion×2, crimson_bomb×2, ice_crystal×3。記録(records)タブで回想可。

## 注意
- iPhone Safari: モーダル誤タップ・スクロール干渉対策。
- iron_key_sealed 付与箇所は game.html 11570行付近で確認。
