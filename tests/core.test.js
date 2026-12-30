// 実行: node --test tests/core.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../app/src/main/assets/core.js');

const T1 = '2026-01-01T00:00:00.000Z', T2 = '2026-01-02T00:00:00.000Z', T3 = '2026-01-03T00:00:00.000Z', T4 = '2026-01-04T00:00:00.000Z';
// 架空の見本。実際のレシピは入れない
const sample = (over = {}) => ({
  format: 'recipe-box', version: 1, id: 'test-dish', title: 'テスト焼き', summary: '確認用の架空の料理', category: '主菜', tags: ['確認用'],
  servings: { amount: 4, unit: '人分' }, time: { work_min: 15, total_min: null }, tested: '未試作',
  key_points: [{ point: '後で混ぜる', reason: '確認のため' }],
  ingredients: [
    { group: '買い足し', name: '材料カブ', amount: 320, unit: 'g', note: '4切れ' },
    { group: '調味料', name: '調味料B', amount: 1.5, unit: '大さじ', note: '' },
    { group: '常備食材', name: '材料C', amount: null, unit: '', note: '少々' }],
  steps: [
    { title: '焼く', text: '両面を焼く。', tool: 'グリル', temp_c: null, heat: '中火', timer_min: 8 },
    { title: '混ぜる', text: '全体を混ぜる。', tool: '', temp_c: null, heat: '', timer_min: null }],
  tips: [], storage: '', constraint_check: { ok: true, notes: [] }, source: { chat_url: null, chat_title: '' }, ...over,
});
// 1.0.6 で保存できた、今は画面に出さないデータ
const old106 = vid => ({ status: '定番', chat_url: 'https://claude.ai/chat/x', logs: [{ lid: 'l1', vid, date: '2026-01-01', changed: '"引用" と\n改行', note: 'よい', at: '2026-01-01T00:00:00.000Z' }] });
const errorsOf = over => C.validate(sample(over)).errors;
const add = (s, r, at = T1) => C.addRecipe(s, r, JSON.stringify(r), at);

test('正常なJSON', () => {
  const raw = JSON.stringify(sample(), null, 2);
  const items = C.extract(raw);
  assert.equal(items.length, 1);
  assert.equal(items[0].raw, raw);
  assert.deepEqual(C.validate(items[0].data), { newer: 0, errors: [] });
});

test('前後に文章や ``` があっても取り出す', () => {
  const raw = JSON.stringify(sample({ summary: '波かっこ } や { と \\" を含む "説明"' }), null, 2);
  for (const text of ['できました {メモ} です。\n```json\n' + raw + '\n```\n調整 { できます。', '開いたまま { の文\n' + raw]) {
    const items = C.extract(text);
    assert.equal(items.length, 1);
    assert.equal(items[0].raw, raw);
  }
});

test('複数件を順に取り出す。配列でも、途中に壊れたものがあってもよい', () => {
  const a = sample({ id: 'a' }), b = sample({ id: 'b' });
  assert.deepEqual(C.extract('1つ目' + JSON.stringify(a) + '2つ目' + JSON.stringify(b)).map(x => x.data.id), ['a', 'b']);
  assert.deepEqual(C.extract(JSON.stringify([a, b])).map(x => x.data.id), ['a', 'b']);
  assert.deepEqual(C.extract(JSON.stringify({ recipes: [a, b] })).map(x => x.data.id), ['a', 'b']);
  const broken = JSON.stringify(sample({ id: 'x' })).replace('"version":1,', '"version":1,,');
  assert.deepEqual(C.extract([JSON.stringify(a), broken, JSON.stringify(b)].join('\n')).map(x => x.kind), ['recipe', 'broken', 'recipe']);
});

test('壊れたJSONは場所を日本語で示す', () => {
  const raw = JSON.stringify(sample(), null, 2);
  assert.match(C.extract(raw.slice(0, -40))[0].error, /途中で切れている/);
  assert.match(C.extract(raw.replace('"version": 1,', '"version": 1,,'))[0].error, /3行目/);
  assert.deepEqual(C.extract('ただの文章 {} です'), []);
});

test('必須項目の欠落を、項目名つきで示す', () => {
  for (const k of Object.keys(sample()).filter(k => k !== 'source')) {
    const r = sample(); delete r[k];
    const { errors } = C.validate(r);
    assert.equal(errors.length, 1, k);
    assert.ok(errors[0].includes(k) && errors[0].includes('項目がありません'), errors[0]);
  }
  for (const [list, keys] of [['ingredients', ['group', 'name', 'amount', 'unit', 'note']], ['steps', ['title', 'text', 'tool', 'temp_c', 'heat', 'timer_min']], ['key_points', ['point', 'reason']]])
    for (const k of keys) {
      const r = sample(); delete r[list][0][k];
      assert.ok(C.validate(r).errors.some(e => e.includes('1番目') && e.includes('(' + k + ')')), list + '.' + k);
    }
});

test('数値欄の文字列を示す', () => {
  const r = sample();
  r.ingredients[0].amount = '320'; r.steps[0].timer_min = '8-10'; r.steps[0].temp_c = '約180'; r.time.total_min = '約15'; r.servings.amount = '4';
  const { errors } = C.validate(r);
  assert.equal(errors.length, 5);
  assert.ok(errors.includes('作り方(steps)の1番目「焼く」の時間(timer_min): 文字「8-10」が入っています。数値だけ、不明ならnullが必要です'), errors.join('\n'));
});

test('決まりに合わない値を示す', () => {
  assert.match(errorsOf({ id: 'Test_1' })[0], /^id/);
  assert.match(errorsOf({ category: '主食・主菜' })[0], /分類/);
  assert.match(errorsOf({ tested: '定番' })[0], /試作の状況/);
  assert.match(errorsOf({ ingredients: [] })[0], /1つ以上/);
  const ing = x => errorsOf({ ingredients: [{ group: '調味料', name: 'A', amount: 1, unit: 'g', note: '', ...x }] });
  assert.deepEqual(ing({}), []);
  assert.match(ing({ unit: '個' })[0], /単位/);
  assert.match(ing({ amount: null })[0], /単位/);
  assert.match(ing({ amount: null, unit: '' })[0], /少々/);
  assert.match(ing({ group: '例外使用' })[0], /理由/);
  assert.match(ing({ amount: -1 })[0], /0以上/);
  assert.ok(errorsOf({ steps: [null] }).length && errorsOf({ servings: null }).length && errorsOf({ tags: 'a' }).length);
});

test('知らない項目は残す。version 2以上は更新が必要', () => {
  const r = sample({ future: { a: 1 } });
  assert.deepEqual(C.validate(r).errors, []);
  const { state, uid } = add(C.emptyState(), r);
  assert.deepEqual(C.recipeOf(C.find(state, uid)).future, { a: 1 });
  assert.equal(C.version(C.find(state, uid)).raw, JSON.stringify(r));
  assert.deepEqual(C.validate({ format: 'recipe-box', version: 2 }), { newer: 2, errors: [] });
});

test('直してもらう文章に、誤りと元のJSONが入る', () => {
  const t = C.fixRequest('{"a":1}', ['誤りA', '誤りB']);
  assert.ok(t.includes('- 誤りA\n- 誤りB') && t.includes('```json\n{"a":1}\n```'));
});

test('取り込み時の状態は tested に合わせる', () => {
  const st = t => add(C.emptyState(), sample({ tested: t })).state.recipes[0].status;
  assert.equal(st('未試作'), '候補');
  assert.equal(st('試作済み'), '試作済み');
});

test('同じidか同じ料理名を見つける', () => {
  const { state } = add(C.emptyState(), sample());
  assert.equal(C.findSame(state, sample({ title: '別の名前' })).length, 1);
  assert.equal(C.findSame(state, sample({ id: 'other' })).length, 1);
  assert.equal(C.findSame(state, sample({ id: 'other', title: '別の名前' })).length, 0);
  assert.equal(add(state, sample(), T2).state.recipes.length, 2);
});

test('同一idの更新で、前の内容も、1.0.6で付けた記録などのデータも残り、前の内容に戻せる', () => {
  const { state: s, uid } = add(C.emptyState(), sample());
  Object.assign(s.recipes[0], old106(s.recipes[0].current));
  const before = JSON.stringify(s), first = C.find(s, uid).current;
  const s2 = C.revise(s, uid, sample({ title: 'テスト焼き改' }), 'raw2', T2);
  assert.equal(JSON.stringify(s), before, '元のデータは変えない');
  const e = C.find(s2, uid);
  assert.equal(s2.recipes.length, 1);
  assert.equal(C.recipeOf(e).title, 'テスト焼き改');
  assert.deepEqual([e.status, e.chat_url, e.versions.length, e.logs], ['定番', 'https://claude.ai/chat/x', 2, old106(first).logs]);
  const s3 = C.restore(s2, uid, first, T3);
  assert.equal(C.recipeOf(C.find(s3, uid)).title, 'テスト焼き');
  assert.equal(C.find(s3, uid).versions.length, 2);
  assert.ok(C.openState(JSON.stringify(s3)).state);
});

const memoOf = (r, over) => C.fromMemo(r, { ...C.toMemo(r), ...over }).recipe;

test('編集用の文章は、そのまま保存しても元のレシピと同じ', () => {
  const r = sample({ future: 1 });
  r.ingredients[0].extra = 'x';
  const memo = C.toMemo(r);
  assert.equal(memo.ingredients, '【買い足し】\n材料カブ 320g(4切れ)\n\n【常備食材】\n材料C 少々\n\n【調味料】\n調味料B 大さじ1.5');
  assert.equal(memo.steps, '焼く\n両面を焼く。\nグリル / 中火 / 8分\n\n混ぜる\n全体を混ぜる。');
  assert.deepEqual(memoOf(r, {}), r);
});

test('文章を直した行だけが変わる', () => {
  const r = sample({ future: 1 });
  r.ingredients[0].extra = 'x';
  const n = memoOf(r, { ingredients: '【買い足し】\n材料カブ 320g(4切れ)\n玉ねぎ 1個\n豆腐 ３００ｇ（１丁）\n【調味料】\n調味料B 大さじ2\n酢 大さじ1/2\n塩', steps: '焼く\n両面を焼く。\nグリル / 中火 / 8分\n\n\n皿に盛る。\n\n仕上げ\n混ぜる。\n弱火 / 3分' });
  assert.deepEqual(n.ingredients.map(x => [x.group, x.name, x.amount, x.unit, x.note]), [
    ['買い足し', '材料カブ', 320, 'g', '4切れ'], ['買い足し', '玉ねぎ', null, '', '1個'], ['買い足し', '豆腐', 300, 'g', '1丁'],
    ['調味料', '調味料B', 2, '大さじ', ''], ['調味料', '酢', null, '', '大さじ1/2'], ['調味料', '塩', null, '', '']]);
  assert.equal(n.ingredients[0].extra, 'x');
  assert.deepEqual(n.steps[0], r.steps[0]);
  assert.deepEqual(n.steps.slice(1).map(x => [x.title, x.text]), [['', '皿に盛る。'], ['仕上げ', '混ぜる。\n弱火 / 3分']]);
  assert.equal(n.future, 1);
  assert.equal(C.shoppingText(n), '材料カブ 320g(4切れ)\n玉ねぎ 1個\n豆腐 300g(1丁)');
  // 直した内容を開いて保存し直しても変わらない
  assert.deepEqual(memoOf(n, { title: n.title + ' ' }), n);
  const again = C.toMemo(n);
  assert.equal(C.toMemo(memoOf(n, { ingredients: again.ingredients + '\n' })).ingredients, again.ingredients);
});

test('ほかの欄の編集と、使えない内容', () => {
  const r = sample();
  const n = memoOf(r, { servings: '２人分', points: '要点だけ\n\n要点\n理由', tips: '一つ目\n\n二つ目', tags: '魚、 夏', storage: '冷蔵', summary: '' });
  assert.deepEqual([n.servings, n.key_points, n.tips, n.tags, n.storage, n.summary], [{ amount: 2, unit: '人分' }, [{ point: '要点だけ', reason: '' }, { point: '要点', reason: '理由' }], ['一つ目', '二つ目'], ['魚', '夏'], '冷蔵', '']);
  assert.equal(C.servings(memoOf(r, { servings: '' })), '');
  assert.match(C.fromMemo(r, { ...C.toMemo(r), title: ' ' }).error, /料理名/);
  assert.match(C.fromMemo(r, { ...C.toMemo(r), ingredients: '【その他】\nA' }).error, /【その他】は使えません/);
  const empty = memoOf(r, { ingredients: '', steps: '', points: '' });
  assert.deepEqual([empty.ingredients, empty.steps, empty.key_points], [[], [], []]);
});

test('アプリ内の編集は新しい版になる', () => {
  const { state, uid } = add(C.emptyState(), sample());
  const s = C.edit(state, uid, memoOf(sample(), { title: '直した' }), '編集', T2), e = C.find(s, uid);
  assert.deepEqual(e.versions.map(v => v.recipe.title), ['テスト焼き', '直した']);
  assert.equal(e.versions[1].root, e.versions[0].vid);
  assert.ok(C.openState(JSON.stringify(s)).state);
});

test('書き出しと読み込みの往復', () => {
  let { state: s, uid } = add(C.emptyState(), sample({ future: '残る' }));
  s = C.revise(s, uid, sample({ title: '改' }), 'raw', T2);
  Object.assign(C.find(s, uid), old106(C.find(s, uid).current));
  s = add(s, sample({ id: 'b', title: 'B' }), T4).state;
  const back = C.openState(JSON.stringify(s));
  assert.deepEqual(back, { state: s, migrated: false });
  assert.deepEqual(C.merge(s, back.state), s);
  assert.equal(C.extract(JSON.stringify(s))[0].kind, 'backup');
});

test('統合は、両方の版と記録を残し、状態は後で変えた方に合わせる', () => {
  const { state: base, uid } = add(C.emptyState(), sample());
  const log = (note, at) => ({ lid: note, vid: base.recipes[0].current, date: '2026-01-02', changed: '', note, at });
  const a = C.copy(base);
  a.recipes[0].logs.push(log('a', T2));
  let b = C.revise(base, uid, sample({ title: '改' }), 'raw', T3);
  b.recipes[0].logs.push(log('b', T3));
  b.recipes[0].status = '定番';
  b = add(b, sample({ id: 'b', title: 'B' }), T3).state;
  for (const m of [C.merge(a, b), C.merge(b, a)]) {
    const e = C.find(m, uid);
    assert.equal(m.recipes.length, 2);
    assert.deepEqual([e.status, C.recipeOf(e).title, e.versions.length], ['定番', '改', 2]);
    assert.deepEqual(e.logs.map(l => l.note).sort(), ['a', 'b']);
    assert.ok(C.openState(JSON.stringify(m)).state);
  }
});

test('読めないデータ、新しいデータは、空として扱わずエラーにする', () => {
  const good = JSON.stringify(add(C.emptyState(), sample()).state);
  for (const t of ['', 'null', '[]', '{}', good.slice(0, -5), good.replace('"steps"', '"stepz"'), good.replace('"logs":[]', '"logs":[{}]'), good.replace('"recipes"', '"x"')]) {
    const o = C.openState(t);
    assert.ok(o.error && !o.state, t.slice(0, 40));
  }
  assert.equal(C.openState(good.replace('"schema":2', '"schema":3')).newer, true);
});

test('旧データは順に移行してから検査する', () => {
  const now = JSON.stringify(add(C.emptyState(), sample()).state);
  const o = C.openState(now, { 2: s => ({ ...s, a: 1 }), 3: s => ({ ...s, b: s.a + 1 }) }, 4);
  assert.deepEqual([o.migrated, o.state.schema, o.state.b, o.state.recipes.length], [true, 4, 2, 1]);
  assert.match(C.openState(now, {}, 3).error, /変換できません/);
});

const CHAT = 'https://claude.ai/chat/';
const src = (chat_url, chat_title = '') => ({ chat_url, chat_title });
const without = r => { const { source, ...rest } = r; return rest; };

test('元のチャットのURLは https://claude.ai/chat/ で始まるものだけ', () => {
  for (const ok of [CHAT + 'abc-123', ' ' + CHAT + 'abc?x=1#y ']) assert.equal(C.chatUrl(ok), ok.trim());
  for (const ng of [CHAT, 'http://claude.ai/chat/a', 'https://claude.ai/share/a', 'https://claude.ai.example.com/chat/a', 'https://example.com/?' + CHAT + 'a', 'javascript:alert(1)//' + CHAT + 'a', CHAT + 'a b', CHAT + 'a"b', CHAT + 'a\nb', '', null, undefined, 5, {}]) assert.equal(C.chatUrl(ng), null, String(ng));
});

test('source の取り込み。なくても、不正でも、取り込みは止めない', () => {
  const got = r => { assert.deepEqual(C.validate(r), { newer: 0, errors: [] }); const { state, uid } = add(C.emptyState(), r); assert.ok(C.openState(JSON.stringify(state)).state); return C.recipeOf(C.find(state, uid)).source; };
  assert.deepEqual(got(sample({ source: src(CHAT + 'a', '題名') })), src(CHAT + 'a', '題名'));
  assert.deepEqual(got(without(sample())), src(null));
  assert.deepEqual(got(sample({ source: null })), src(null));
  assert.deepEqual(got(sample({ source: src('https://example.com/a', '題名') })), src(null, '題名'));
  assert.deepEqual(got(sample({ source: { chat_url: 5, chat_title: 5 } })), src(null));
  const bad = v => C.readSource(v).bad;
  assert.deepEqual([undefined, null, src(null), src(''), src(CHAT + 'a'), src('https://example.com/a'), src(5)].map(bad), [false, false, false, false, false, true, true]);
  // 元のJSONは書かれていたとおりに残る
  const r = sample({ source: src('https://example.com/a') });
  assert.equal(add(C.emptyState(), r).state.recipes[0].versions[0].raw, JSON.stringify(r));
});

test('同じidの更新。URLがなければ今のURLを残し、旧版には旧版のURLを残す', () => {
  const { state: s, uid } = add(C.emptyState(), sample({ source: src(CHAT + 'old', '前の題名') }));
  const after = (r, from = s) => { const e = C.find(C.revise(from, uid, r, 'raw', T2), uid); assert.deepEqual(e.versions[0].recipe.source, C.recipeOf(C.find(from, uid)).source); return C.recipeOf(e).source; };
  for (const r of [without(sample()), sample(), sample({ source: null }), sample({ source: src(null, '別の題名') }), sample({ source: src('https://example.com/a') })]) assert.deepEqual(after(r), src(CHAT + 'old', '前の題名'));
  assert.deepEqual(after(sample({ source: src(CHAT + 'new', '新しい題名') })), src(CHAT + 'new', '新しい題名'));
  const s2 = C.revise(s, uid, sample({ source: src(CHAT + 'new') }), 'raw', T2), first = C.find(s2, uid).versions[0].vid;
  assert.deepEqual(C.find(s2, uid).versions.map(v => v.recipe.source.chat_url), [CHAT + 'old', CHAT + 'new']);
  assert.equal(C.recipeOf(C.find(C.restore(s2, uid, first, T3), uid)).source.chat_url, CHAT + 'old');
  const none = add(C.emptyState(), without(sample()));
  assert.deepEqual(C.recipeOf(C.find(C.revise(none.state, none.uid, sample({ source: src(null, '題名だけ') }), 'raw', T2), none.uid)).source, src(null, '題名だけ'));
});

test('元のチャットの手動での編集', () => {
  const r = sample({ source: src(CHAT + 'a', '題名') });
  assert.deepEqual(memoOf(r, {}), r);
  assert.deepEqual(memoOf(r, { chat_url: ' ' + CHAT + 'b ', chat_title: ' 新 ' }).source, src(CHAT + 'b', '新'));
  assert.deepEqual(memoOf(r, { chat_url: '' }).source, src(null, '題名'));
  assert.match(C.fromMemo(r, { ...C.toMemo(r), chat_url: 'https://example.com/a' }).error, /https:\/\/claude\.ai\/chat\//);
  assert.deepEqual(r.source, src(CHAT + 'a', '題名'));
});

/** 1.0.8 までの保存データの見本(schema 1)。source は知らない項目として残っていただけ */
function schema1(url) {
  const { state: s, uid } = add(C.emptyState(), sample({ future: '残る' }));
  const s2 = C.edit(s, uid, sample({ title: '編集後' }), '編集', T2), e = s2.recipes[0];
  Object.assign(e, old106(e.versions[0].vid), { chat_url: url });
  for (const v of e.versions) v.recipe = without(v.recipe);
  s2.schema = 1;
  return s2;
}

test('schema 1 からの移行。データを消さず、手入力のURLを引き継ぐ', () => {
  const old = schema1(CHAT + 'manual');
  old.recipes[0].versions[1].recipe.source = src(CHAT + 'own', '題名');
  const o = C.openState(JSON.stringify(old));
  assert.deepEqual([o.migrated, o.state.schema], [true, 2]);
  assert.deepEqual(o.state.recipes[0].versions.map(v => v.recipe.source), [src(CHAT + 'manual'), src(CHAT + 'own', '題名')]);
  // source と schema 以外は、移行の前後で同じ
  const strip = s => { const c = C.copy(s); delete c.schema; for (const e of c.recipes) for (const v of e.versions) delete v.recipe.source; return c; };
  assert.deepEqual(strip(o.state), strip(old));
  // 受け付けない形のURLでも、元の値は残る
  const x = C.openState(JSON.stringify(schema1('https://claude.ai/share/x'))).state.recipes[0];
  assert.deepEqual([x.chat_url, x.versions[0].recipe.source], ['https://claude.ai/share/x', src(null)]);
  // 移行したものは、もう一度開いても変わらない
  assert.deepEqual(C.openState(JSON.stringify(o.state)), { state: o.state, migrated: false });
});

test('バックアップの往復と統合に source が含まれる。旧形式のバックアップも読める', () => {
  const { state: s, uid } = add(C.emptyState(), sample({ source: src(CHAT + 'a', '題名') }));
  const s2 = C.revise(s, uid, sample({ source: src(CHAT + 'b', '改') }), 'raw', T2);
  const back = C.openState(JSON.stringify(s2)).state;
  assert.deepEqual(back, s2);
  for (const m of [C.merge(s, back), C.merge(C.emptyState(), back)]) assert.deepEqual(m.recipes[0].versions.map(v => v.recipe.source), [src(CHAT + 'a', '題名'), src(CHAT + 'b', '改')]);
  const old = C.openState(JSON.stringify(schema1(CHAT + 'manual'))).state;
  const m = C.merge(s2, old);
  assert.equal(m.recipes.length, 2);
  assert.ok(C.openState(JSON.stringify(m)).state);
});

test('検索。新しく取り込んだ順', () => {
  let s = add(C.emptyState(), sample(), T1).state;
  s = add(s, sample({ id: 'b', title: 'スープ', tags: ['温かい'] }), T2).state;
  s = add(s, sample({ id: 'c', title: 'サラダ' }), T3).state;
  const names = q => C.list(s, q).map(e => C.recipeOf(e).title);
  assert.deepEqual(names(), ['サラダ', 'スープ', 'テスト焼き']);
  assert.deepEqual(names('すーぷ'), ['スープ']);
  assert.deepEqual(names('温かい かぶ'), ['スープ']);
  assert.equal(names('材料かぶ').length, 3);
  assert.equal(names('ない').length, 0);
});

test('リポジトリの文字はCP932にあるものだけ', () => {
  const root = path.join(__dirname, '..'), table = new Set();
  const dec = new TextDecoder('shift_jis', { fatal: true });
  for (let a = 0x81; a <= 0xfc; a++) for (let b = 0x40; b <= 0xfc; b++) try { table.add(dec.decode(Uint8Array.of(a, b))); } catch (e) { /* 割り当てなし */ }
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(f => ['.git', 'build', '.gradle', 'node_modules'].includes(f.name) ? [] : f.isDirectory() ? walk(path.join(d, f.name)) : [path.join(d, f.name)]);
  for (const f of walk(root).filter(f => /\.(js|html|css|java|xml|md|yml|py|sh|gradle)$/.test(f)))
    for (const c of fs.readFileSync(f, 'utf8')) if (c.charCodeAt(0) > 127 && !table.has(c)) assert.fail(path.relative(root, f) + ' に使えない文字: ' + c);
});
