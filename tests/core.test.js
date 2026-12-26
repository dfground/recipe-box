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

test('同一idの更新で、旧版、記録、状態、URLを残し、旧版に戻せる', () => {
  let { state: s, uid } = add(C.emptyState(), sample());
  s = C.putLog(s, uid, { date: '2026-01-01', changed: '塩を減らした', note: 'よい' }, T1);
  s = C.setStatus(s, uid, '定番', T1);
  s = C.setUrl(s, uid, 'https://claude.ai/chat/x', T1);
  const before = JSON.stringify(s), old = C.find(s, uid).current;
  const s2 = C.revise(s, uid, sample({ title: 'テスト焼き改' }), 'raw2', T2);
  assert.equal(JSON.stringify(s), before, '元のデータは変えない');
  const e = C.find(s2, uid);
  assert.equal(s2.recipes.length, 1);
  assert.equal(C.recipeOf(e).title, 'テスト焼き改');
  assert.deepEqual([e.status, e.chat_url, e.versions.length, e.logs.length, e.logs[0].vid], ['定番', 'https://claude.ai/chat/x', 2, 1, old]);
  assert.equal(C.revisionUncooked(e), true);
  const s3 = C.restore(s2, uid, old, T3);
  assert.equal(C.recipeOf(C.find(s3, uid)).title, 'テスト焼き');
  assert.equal(C.find(s3, uid).versions.length, 2);
  assert.equal(C.revisionUncooked(C.find(s3, uid)), false);
  assert.equal(C.revisionUncooked(C.find(C.putLog(s2, uid, { date: '2026-01-02', changed: '', note: '' }, T3), uid)), false);
});

test('アプリ内の編集は新しい版になり、未知の項目も残る', () => {
  let { state: s, uid } = add(C.emptyState(), sample({ future: 1 }));
  const r = C.copy(C.recipeOf(C.find(s, uid)));
  r.ingredients[1].amount = 1;
  s = C.edit(s, uid, r, '材料を編集', T2);
  const e = C.find(s, uid);
  assert.equal(C.recipeOf(e).ingredients[1].amount, 1);
  assert.equal(C.recipeOf(e).future, 1);
  assert.equal(e.versions[0].recipe.ingredients[1].amount, 1.5);
  assert.equal(C.revisionUncooked(e), false);
});

test('記録の追加、書き直し、削除。候補は試作済みになる', () => {
  let { state: s, uid } = add(C.emptyState(), sample());
  s = C.putLog(s, uid, { date: '2026-01-01', changed: '', note: 'A' }, T1);
  s = C.putLog(s, uid, { date: '2026-02-01', changed: '', note: 'B' }, T2);
  assert.equal(C.find(s, uid).status, '試作済み');
  const { lid } = C.find(s, uid).logs[0];
  s = C.putLog(s, uid, { lid, date: '2026-03-01', changed: '', note: 'A2' }, T3);
  assert.deepEqual(C.logsNewFirst(C.find(s, uid)).map(l => l.note), ['A2', 'B']);
  assert.equal(C.find(C.removeLog(s, uid, lid, T4), uid).logs.length, 1);
});

test('書き出しと読み込みの往復', () => {
  let { state: s, uid } = add(C.emptyState(), sample({ future: '残る' }));
  s = C.revise(s, uid, sample({ title: '改' }), 'raw', T2);
  s = C.putLog(s, uid, { date: '2026-01-02', changed: '"引用" と\n改行', note: '' }, T3);
  s = add(s, sample({ id: 'b', title: 'B' }), T4).state;
  const back = C.openState(JSON.stringify(s));
  assert.deepEqual(back, { state: s, migrated: false });
  assert.deepEqual(C.merge(s, back.state), s);
  assert.equal(C.extract(JSON.stringify(s))[0].kind, 'backup');
});

test('統合は、両方の版と記録を残し、状態は後で変えた方に合わせる', () => {
  const { state: base, uid } = add(C.emptyState(), sample());
  let a = C.putLog(base, uid, { date: '2026-01-02', changed: '', note: 'a' }, T2);
  let b = C.revise(base, uid, sample({ title: '改' }), 'raw', T2);
  b = C.setStatus(C.putLog(b, uid, { date: '2026-01-03', changed: '', note: 'b' }, T3), uid, '定番', T3);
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

test('検索、絞り込み、並べ替え', () => {
  let s = add(C.emptyState(), sample(), T1).state;
  let r = add(s, sample({ id: 'b', title: 'スープ', category: '汁物', tags: ['温かい'], tested: '試作済み' }), T2); s = r.state;
  s = add(s, sample({ id: 'c', title: 'サラダ', category: '副菜' }), T3).state;
  const names = o => C.list(s, o).map(e => C.recipeOf(e).title);
  assert.deepEqual(names(), ['サラダ', 'スープ', 'テスト焼き']);
  assert.deepEqual(names({ q: 'すーぷ' }), ['スープ']);
  assert.deepEqual(names({ q: '温かい かぶ' }), ['スープ']);
  assert.equal(names({ q: 'ザイリョウカブ' }).length, 0);
  assert.equal(names({ q: '材料かぶ' }).length, 3);
  assert.deepEqual(names({ status: '候補', category: '副菜' }), ['サラダ']);
  s = C.putLog(s, s.recipes[0].uid, { date: '2026-01-01', changed: '', note: '' }, T4);
  s = C.putLog(s, s.recipes[1].uid, { date: '2026-01-05', changed: '', note: '' }, T4);
  assert.deepEqual(names({ sort: 'cooked' }), ['スープ', 'テスト焼き', 'サラダ']);
});

test('倍率と買い足しのコピー', () => {
  const r = sample();
  assert.equal(C.amount(r.ingredients[0], 1.5), '480g');
  assert.equal(C.amount(r.ingredients[1], 0.5), '大さじ0.75');
  assert.equal(C.amount(r.ingredients[2], 2), '');
  assert.equal(C.amount({ amount: 0.1, unit: 'g' }, 0.01), '0.01未満g');
  assert.equal(C.servings(r, 1.5), '6人分');
  assert.equal(C.shoppingText(r), '材料カブ 320g(4切れ)');
  assert.equal(C.shoppingText(r, 2), '材料カブ 640g(元の分量で4切れ)');
  assert.deepEqual(['1.25', '１．５', '.5', '0', '-1', 'abc', '', '101'].map(C.parseScale), [1.25, 1.5, 0.5, 0, 0, 0, 0, 0]);
});

test('相談用の文章に、今のレシピと全部の記録が入る', () => {
  let { state: s, uid } = add(C.emptyState(), sample());
  s = C.putLog(s, uid, { date: '2026-01-01', changed: '塩を減らした', note: '薄い' }, T1);
  s = C.revise(s, uid, sample({ title: '改' }), 'raw', T2);
  s = C.putLog(s, uid, { date: '2026-01-03', changed: '', note: 'よい' }, T3);
  const t = C.consultText(C.find(s, uid));
  assert.equal(C.extract(t)[0].data.title, '改');
  assert.ok(t.includes('2026-01-03(今の版)') && t.includes('2026-01-01(2026-01-01の旧版)') && t.includes('塩を減らした'));
});

test('リポジトリの文字はCP932にあるものだけ', () => {
  const root = path.join(__dirname, '..'), table = new Set();
  const dec = new TextDecoder('shift_jis', { fatal: true });
  for (let a = 0x81; a <= 0xfc; a++) for (let b = 0x40; b <= 0xfc; b++) try { table.add(dec.decode(Uint8Array.of(a, b))); } catch (e) { /* 割り当てなし */ }
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(f => ['.git', 'build', '.gradle', 'node_modules'].includes(f.name) ? [] : f.isDirectory() ? walk(path.join(d, f.name)) : [path.join(d, f.name)]);
  for (const f of walk(root).filter(f => /\.(js|html|css|java|xml|md|yml|py|sh|gradle)$/.test(f)))
    for (const c of fs.readFileSync(f, 'utf8')) if (c.charCodeAt(0) > 127 && !table.has(c)) assert.fail(path.relative(root, f) + ' に使えない文字: ' + c);
});
