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
  tips: [], storage: '', constraint_check: { ok: true, notes: [] }, ...over,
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
  for (const k of Object.keys(sample())) {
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
  assert.equal(C.openState(good.replace('"schema":1', '"schema":2')).newer, true);
});

test('旧データは順に移行してから検査する', () => {
  const v1 = JSON.stringify(add(C.emptyState(), sample()).state);
  const o = C.openState(v1, { 1: s => ({ ...s, a: 1 }), 2: s => ({ ...s, b: s.a + 1 }) }, 3);
  assert.deepEqual([o.migrated, o.state.schema, o.state.b, o.state.recipes.length], [true, 3, 2, 1]);
  assert.match(C.openState(v1, {}, 2).error, /変換できません/);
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
