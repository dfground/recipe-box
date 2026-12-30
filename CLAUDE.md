# レシピ帖

定番のレシピだけを入れておく、手書きのメモのようなAndroidアプリ。Claudeのチャットで作ったレシピを取り込み、直しながら使う。個人使用で、ストア公開はしない。
リポジトリは公開なので、レシピの実データ、個人情報、鍵、パスワードを入れない。応答、README、コメントは日本語で、CP932にない文字は使わない。

## 仕様

- 取り込み: クリップボード、他アプリの共有、手動の貼り付け。文章が混じっていてもJSONだけを順に取り出し、保存前に内容を見せる。誤りは項目ごとに日本語で示す
- 形式の決まりは core.js の `validate` と `RULES`。知らない項目は残し、元のJSONの文字列も保存する。version が2以上なら更新を促す
- 同じidか同じ料理名があれば「改訂版として更新」「別レシピとして追加」「中止」から選ぶ
- 元のチャット: JSONの `source`(`chat_url` と `chat_title`)を版ごとに持つ。URLがあるときだけ「元のチャットを開く」を出し、ACTION_VIEW で開く。https://claude.ai/chat/ で始まるURLだけを使い、違えばURLだけ空にして知らせる。`source` はなくてもよい
- 更新のとき、新しいJSONに使えるURLがなければ、今のURLと題名を引き継ぐ
- レシピの画面は静的なメモ。置くボタンは「買い足しをコピー」「編集」「元のチャットを開く」だけ。以前の内容と削除は「その他」に入れる
- 編集は1つの画面で、材料や手順を普通の文章として直す(core.js の `toMemo` と `fromMemo`)。直していない行は元のデータのまま残す。書いたとおりに表示し、量や単位の書き方で保存を断らない
- 更新や編集の前の内容は版として残し、戻せるようにする
- 一覧は検索だけ。新しく取り込んだ順
- バックアップは全データを1ファイルに。読み込みは「統合」「全て置き換え」。置き換えの前に退避する
- 作らないもの(利用者の決定): タイマー、調理モード、倍率変更、調理記録、相談用コピー、状態、評価。ほかに写真、クラウド同期、ログイン、広告、解析、アプリ内でのAI呼び出し。権限は何も付けない

## 構成

- `app/src/main/assets/core.js`: 取り出し、検査、データの操作。画面にも端末にも触らない
- `app/src/main/assets/app.js`, `index.html`: 画面
- `Store.java`: 保存。`files/recipes.json` に全データ、`files/saved/` に退避したデータ
- `MainActivity.java`: 画面の入れ物と、共有、ファイルなど端末の機能

保存データは `{format:"recipe-box-backup", schema:2, saved_at, recipes:[{uid, status, chat_url, updated_at, current, versions:[{vid, root, at, label, recipe, raw}], logs:[{lid, vid, date, changed, note, at}]}]}`。書き出したファイルも同じ形。
schema 2 で、各版の `recipe.source` を必ず持つようにした(1.0.8までは schema 1)。
`status`、`logs` と、版の外にある `chat_url` は1.0.6までの機能のもの。画面には出さないが、入っているデータは消さずに残す。

## 守ること

- applicationId `com.dfground.recipebox`、署名鍵、保存ファイル名、ワークフローのファイル名(versionCode の元になる)は無断で変えない
- 保存データの形を変えるときは、`SCHEMA` を増やし、`MIGRATIONS` に移行処理、テストに旧データの見本を足す
- 読めない保存データを「レシピなし」と扱わない。保存を止めて元データを残す
- 配布用APKをデバッグ鍵で署名しない。鍵がなければビルドを失敗させる
- 取り込んだ文字を画面に出すときは必ず `h()` を通す
- 頼まれていない機能、警告、確認画面を増やさない

## 確認

PRの前に次を通す。

- `node --test tests/core.test.js`
- `python3 tests/ui_check.py [画像の保存先]`: 幅360px、ダーク、横長の画面で主な操作をする
- `gradle testReleaseUnitTest`

`tests/update_check.py`(前の版からの上書き更新)は、PRごとにActionsのエミュレータで動く。
