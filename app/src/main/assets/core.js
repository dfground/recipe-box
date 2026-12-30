/* レシピの取り込み、検査、保存データの操作。画面にも端末にも触らない(node でテストする)。
   保存データを変える関数は、元のデータに触らず新しいデータを返す。保存に失敗したら元のまま使い続けるため。 */
(function (root) {
  'use strict';

  const FORMAT = 'recipe-box';
  const BACKUP = 'recipe-box-backup';
  const RECIPE_VERSION = 1;
  const SCHEMA = 2;
  const CATEGORIES = ['主菜', '副菜', '汁物', '主食', '菓子', 'その他'];
  const TESTED = ['未試作', '試作済み'];
  const GROUPS = ['買い足し', '例外使用', '常備食材', '調味料'];
  const UNITS = ['g', 'ml', '大さじ', '小さじ'];
  const STATUSES = ['候補', '試作済み', '定番'];

  /* 保存データの移行。SCHEMA を増やしたら、MIGRATIONS[旧番号] に「旧データを次の番号の形にする関数」を足し、
     tests/core.test.js に旧データの見本とテストを足す。 */
  const MIGRATIONS = {
    // 元のチャットを版ごとに持つ。1.0.6で手入力したURL(chat_url)は、自分のURLがない版に写す。chat_url 自体も消さない
    1: s => {
      for (const e of s.recipes) for (const v of e.versions) {
        const own = readSource(v.recipe.source).source;
        v.recipe.source = own.chat_url ? own : { ...own, chat_url: chatUrl(e.chat_url) };
      }
      return s;
    },
  };

  const RULES = [
    '全項目を必ず出力し、該当がなければ空文字、空配列、nullのいずれかにする',
    'format は "recipe-box"、version は 1',
    'id: 半角英小文字、数字、ハイフンのみ',
    'category: ' + CATEGORIES.join(' / '),
    'tested: ' + TESTED.join(' / '),
    'ingredients の group: 常備食材 / 調味料 / 買い足し / 例外使用。例外使用ではnoteに理由を書く',
    'ingredients の unit: ' + UNITS.join(' / ') + '。個数はnoteに書く。量を決められないものはamountをnull、unitを空文字にし、noteに「少々」等と書く',
    '数値の欄(amount、work_min、total_min、temp_c、timer_min)には数値だけを入れる("8-10" や "約15" は不可)。不明ならnull',
    'timer_min は時間に幅があれば短い方。幅はtextに書く',
    'heat: 弱火 / 中火 / 強火 等。該当しなければ空文字',
    'source: 元のチャット。chat_url は https://claude.ai/chat/ で始まるURL、分からなければ推測せずnull。chat_title は文字列',
  ];

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const copy = v => JSON.parse(JSON.stringify(v));
  const newId = () => root.crypto.randomUUID();

  /* 元のチャット ------------------------------------------------------------ */

  /** 開いてよいURLならそのまま、違えば null */
  function chatUrl(v) {
    const t = typeof v === 'string' ? v.trim() : '';
    return /^https:\/\/claude\.ai\/chat\/[\w\-./?=&#%~]+$/.test(t) ? t : null;
  }

  /** 取り込むJSONの source を読む。項目がなくてもよい。bad は、URLが書いてあるのに使えないとき true */
  function readSource(v) {
    const s = isObj(v) ? v : {};
    const url = chatUrl(s.chat_url), none = s.chat_url == null || s.chat_url === '';
    return { source: { chat_url: url, chat_title: typeof s.chat_title === 'string' ? s.chat_title.trim() : '' }, bad: !url && !none };
  }

  /* 取り出し --------------------------------------------------------------- */

  /** text[start] の { に対応する } の次の位置。閉じていなければ -1 */
  function endOfObject(text, start) {
    let depth = 0, inStr = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inStr) {
        if (c === '\\') i++;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return i + 1;
    }
    return -1;
  }

  const looksRecipe = o => o.format === FORMAT || 'ingredients' in o || 'steps' in o;
  const RECIPE_TEXT = /"format"\s*:\s*"recipe-box"|"ingredients"\s*:|"steps"\s*:/;

  function jsonError(raw, e) {
    const at = /position (\d+)/.exec(e.message);
    let msg = 'JSONとして読めません。';
    if (endOfObject(raw, 0) < 0) msg += '途中で切れているか、閉じる } や " が足りません。';
    else if (at) {
      const pos = Number(at[1]);
      msg += raw.slice(0, pos).split('\n').length + '行目の「' + raw.slice(Math.max(0, pos - 15), pos + 10).replace(/\s+/g, ' ').trim() + '」の付近に誤りがあります。';
    }
    if (/[“”]/.test(raw)) msg += '全角の引用符が混じっています。';
    return msg;
  }

  /** 文章や ``` が混じった文字列から、レシピのJSONを出てきた順に取り出す */
  function extract(text) {
    const found = [];
    let i = 0;
    while ((i = text.indexOf('{', i)) >= 0) {
      const end = endOfObject(text, i);
      let data;
      if (end > 0) try { data = JSON.parse(text.slice(i, end)); } catch (e) { /* 下で壊れたものとして扱う */ }
      const kind = !data ? '' : data.format === BACKUP ? 'backup' : looksRecipe(data) ? 'recipe' : '';
      if (kind) {
        found.push({ kind, raw: text.slice(i, end), data, start: i, end });
        i = end;
      } else i++;
    }
    // 取り出せなかった部分に、レシピらしい壊れたJSONが残っていれば知らせる
    const items = [];
    const broken = (from, to) => {
      const part = text.slice(from, to), open = part.indexOf('{');
      if (open < 0 || !RECIPE_TEXT.test(part)) return;
      let raw = part.slice(open);
      const end = endOfObject(raw, 0);
      if (end > 0) raw = raw.slice(0, end);
      let error = 'JSONとして読めません。';
      try { JSON.parse(raw); } catch (e) { error = jsonError(raw, e); }
      items.push({ kind: 'broken', raw: raw.trim(), error });
    };
    let last = 0;
    for (const f of found) {
      broken(last, f.start);
      items.push({ kind: f.kind, raw: f.raw, data: f.data });
      last = f.end;
    }
    broken(last, text.length);
    return items;
  }

  /* 検査 ------------------------------------------------------------------- */

  function show(v) {
    if (v === undefined) return '項目がありません';
    if (v === null) return 'null になっています';
    if (typeof v === 'string') return v === '' ? '空文字になっています' : '文字「' + v + '」が入っています';
    if (typeof v === 'number') return '数値 ' + v + ' が入っています';
    if (typeof v === 'boolean') return v + ' が入っています';
    return (Array.isArray(v) ? '配列' : 'オブジェクト') + 'が入っています';
  }

  /** 形式を調べる。戻り値は {newer: 新しい形式の番号か0, errors: 日本語の説明} */
  function validate(r) {
    const errors = [];
    const bad = (where, v, want) => errors.push(where + ': ' + show(v) + '。' + want);
    if (!isObj(r)) return { newer: 0, errors: ['全体: ' + show(r) + '。{ } で囲んだレシピが必要です'] };
    if (r.format === FORMAT && typeof r.version === 'number' && r.version > RECIPE_VERSION) return { newer: r.version, errors };

    const str = (o, k, where, filled) => {
      if (typeof o[k] !== 'string' || (filled && !o[k].trim())) { bad(where, o[k], filled ? '1文字以上の文字が必要です' : '文字(なければ空文字)が必要です'); return false; }
      return true;
    };
    const num = (o, k, where, any) => {
      const v = o[k];
      if (v === null) return;
      if (typeof v !== 'number' || !Number.isFinite(v)) bad(where, v, '数値だけ、不明ならnullが必要です');
      else if (!any && v < 0) bad(where, v, '0以上の数値が必要です');
    };
    const one = (o, k, where, list) => { if (!list.includes(o[k])) bad(where, o[k], list.join(' / ') + ' のいずれかが必要です'); };
    const strs = (o, k, where) => {
      if (!Array.isArray(o[k])) return bad(where, o[k], '文字の配列(なければ空配列)が必要です');
      o[k].forEach((v, i) => { if (typeof v !== 'string') bad(where + 'の' + (i + 1) + '番目', v, '文字が必要です'); });
    };
    const objs = (k, where, filled, each) => {
      if (!Array.isArray(r[k])) return bad(where, r[k], '配列が必要です');
      if (filled && !r[k].length) return errors.push(where + ': 空です。1つ以上必要です');
      r[k].forEach((o, i) => {
        const at = where + 'の' + (i + 1) + '番目';
        if (isObj(o)) each(o, at); else bad(at, o, '{ } で囲んだ内容が必要です');
      });
    };
    const named = (at, name) => at + (typeof name === 'string' && name.trim() ? '「' + name + '」' : '');

    if (r.format !== FORMAT) bad('形式(format)', r.format, '"recipe-box" が必要です');
    if (r.version !== RECIPE_VERSION) bad('形式の番号(version)', r.version, '数値の1が必要です');
    if (typeof r.id !== 'string' || !/^[a-z0-9-]+$/.test(r.id)) bad('id', r.id, '半角英小文字、数字、ハイフンだけにしてください');
    str(r, 'title', '料理名(title)', true);
    str(r, 'summary', '概要(summary)');
    one(r, 'category', '分類(category)', CATEGORIES);
    strs(r, 'tags', 'タグ(tags)');
    if (isObj(r.servings)) {
      num(r.servings, 'amount', 'できあがり量の数(servings.amount)');
      str(r.servings, 'unit', 'できあがり量の単位(servings.unit)');
    } else bad('できあがり量(servings)', r.servings, 'amountとunitが必要です');
    if (isObj(r.time)) {
      num(r.time, 'work_min', '作業時間(time.work_min)');
      num(r.time, 'total_min', '合計時間(time.total_min)');
    } else bad('時間(time)', r.time, 'work_minとtotal_minが必要です');
    one(r, 'tested', '試作の状況(tested)', TESTED);
    objs('key_points', 'ポイント(key_points)', false, (o, at) => {
      str(o, 'point', at + 'の内容(point)', true);
      str(o, 'reason', at + 'の根拠(reason)');
    });
    objs('ingredients', '材料(ingredients)', true, (o, at) => {
      at = named(at, o.name);
      one(o, 'group', at + 'の区分(group)', GROUPS);
      str(o, 'name', at + 'の名前(name)', true);
      num(o, 'amount', at + 'の分量(amount)');
      const note = str(o, 'note', at + 'の補足(note)');
      if (o.amount === null) {
        if (o.unit !== '') bad(at + 'の単位(unit)', o.unit, '分量がnullのときは空文字にしてください');
        if (note && !o.note.trim()) errors.push(at + 'の補足(note): 分量がないときは「少々」等が必要です');
      } else one(o, 'unit', at + 'の単位(unit)', UNITS);
      if (note && o.group === '例外使用' && o.amount !== null && !o.note.trim()) errors.push(at + 'の補足(note): 例外使用のときは理由が必要です');
    });
    objs('steps', '作り方(steps)', true, (o, at) => {
      at = named(at, o.title);
      str(o, 'title', at + 'の見出し(title)');
      str(o, 'text', at + 'の説明(text)', true);
      str(o, 'tool', at + 'の道具(tool)');
      num(o, 'temp_c', at + 'の温度(temp_c)', true);
      str(o, 'heat', at + 'の火加減(heat)');
      num(o, 'timer_min', at + 'の時間(timer_min)');
    });
    strs(r, 'tips', 'コツ(tips)');
    str(r, 'storage', '保存(storage)');
    if (r.constraint_check !== null) {
      if (isObj(r.constraint_check)) {
        const c = r.constraint_check;
        if (typeof c.ok !== 'boolean' && c.ok !== null) bad('条件の確認(constraint_check.ok)', c.ok, 'true / false / null のいずれかが必要です');
        strs(c, 'notes', '条件の確認(constraint_check.notes)');
      } else bad('条件の確認(constraint_check)', r.constraint_check, 'okとnotesが必要です');
    }
    return { newer: 0, errors };
  }

  function fixRequest(raw, errors) {
    return ['次のレシピJSONを「レシピ帖」アプリに取り込めませんでした。誤りを直した全文を、JSONだけで出力してください。料理の内容は変えないでください。',
      '', '誤り:', ...errors.map(e => '- ' + e), '', '形式の決まり:', ...RULES.map(e => '- ' + e), '', '元のJSON:', '```json', raw, '```'].join('\n');
  }

  /* 保存データ ------------------------------------------------------------- */

  const emptyState = () => ({ format: BACKUP, schema: SCHEMA, saved_at: '', recipes: [] });

  /** 画面に出せる最低限の形になっているか。おかしければ説明を返す */
  function checkState(s) {
    const arr = Array.isArray;
    if (!arr(s.recipes)) return 'レシピの一覧がありません';
    for (const [i, e] of s.recipes.entries()) {
      const at = (i + 1) + '件目のレシピ';
      if (!isObj(e) || typeof e.uid !== 'string' || !STATUSES.includes(e.status) || typeof e.chat_url !== 'string' || typeof e.updated_at !== 'string') return at + 'の情報が読めません';
      if (!arr(e.versions) || !e.versions.some(v => isObj(v) && v.vid === e.current)) return at + 'の版が読めません';
      for (const v of e.versions) {
        const r = isObj(v) && v.recipe;
        if (!isObj(r) || typeof v.vid !== 'string' || typeof v.root !== 'string' || typeof v.at !== 'string' || typeof v.label !== 'string' || typeof r.id !== 'string' || typeof r.title !== 'string' || !isObj(r.servings) || !isObj(r.time) ||
          !isObj(r.source) || !(r.source.chat_url === null || typeof r.source.chat_url === 'string') || typeof r.source.chat_title !== 'string' ||
          ![r.tags, r.tips].every(a => arr(a)) || ![r.key_points, r.ingredients, r.steps].every(a => arr(a) && a.every(isObj))) return at + 'の内容が読めません';
      }
      if (!arr(e.logs) || !e.logs.every(l => isObj(l) && typeof l.lid === 'string' && typeof l.vid === 'string' && typeof l.date === 'string' && typeof l.at === 'string' && typeof l.changed === 'string' && typeof l.note === 'string')) return at + 'の調理記録が読めません';
    }
    if (new Set(s.recipes.map(e => e.uid)).size !== s.recipes.length) return '同じ管理番号のレシピが重複しています';
    return '';
  }

  /** 保存データかバックアップの文字列を開く。{state, migrated} か {error, newer} */
  function openState(text, migrations = MIGRATIONS, schema = SCHEMA) {
    let s;
    try { s = JSON.parse(text); } catch (e) { return { error: 'ファイルの中身がJSONとして読めません' }; }
    if (!isObj(s) || s.format !== BACKUP || !Number.isInteger(s.schema) || s.schema < 1) return { error: 'レシピ帖のデータではありません' };
    if (s.schema > schema) return { error: '新しい版のアプリで作ったデータです。アプリの更新が必要です', newer: true };
    const migrated = s.schema < schema;
    try {
      while (s.schema < schema) { const next = s.schema + 1; s = migrations[s.schema](s); s.schema = next; }
    } catch (e) { return { error: '古い形式のデータを変換できません' }; }
    const error = checkState(s);
    return error ? { error } : { state: s, migrated };
  }

  const find = (s, uid) => s.recipes.find(e => e.uid === uid);
  const version = (e, vid) => e.versions.find(v => v.vid === (vid || e.current));
  const recipeOf = e => version(e).recipe;
  const norm = t => String(t).normalize('NFKC').toLowerCase().replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));

  function change(s, uid, now, fn) {
    const next = copy(s), e = find(next, uid);
    if (!e) throw new Error('レシピが見つかりません');
    fn(e);
    e.updated_at = now;
    return next;
  }

  /** 同じidか同じ料理名のレシピ */
  const findSame = (s, r) => s.recipes.filter(e => recipeOf(e).id === r.id || norm(recipeOf(e).title).trim() === norm(r.title).trim());

  /** before は更新前のレシピ。新しいJSONに使えるURLがなければ、今のURLと題名を引き継ぐ */
  function importVersion(r, raw, now, before) {
    const vid = newId(), own = readSource(r.source).source;
    const source = !own.chat_url && before && before.source.chat_url ? before.source : own;
    return { vid, root: vid, at: now, label: '取り込み', recipe: copy({ ...r, source }), raw };
  }

  function addRecipe(s, r, raw, now) {
    const next = copy(s), v = importVersion(r, raw, now), uid = newId();
    next.recipes.push({ uid, status: r.tested === '試作済み' ? '試作済み' : '候補', chat_url: '', updated_at: now, current: v.vid, versions: [v], logs: [] });
    return { state: next, uid };
  }

  /** 改訂版として更新。旧版は、旧版のURLも含めてそのまま残す */
  const revise = (s, uid, r, raw, now) => change(s, uid, now, e => {
    const v = importVersion(r, raw, now, recipeOf(e));
    e.versions.push(v);
    e.current = v.vid;
  });

  /** アプリ内での編集も新しい版にして、前の内容に戻せるようにする。root は元になった取り込みの版 */
  const edit = (s, uid, r, label, now) => change(s, uid, now, e => {
    const v = { vid: newId(), root: version(e).root, at: now, label, recipe: copy(r), raw: null };
    e.versions.push(v);
    e.current = v.vid;
  });

  const restore = (s, uid, vid, now) => change(s, uid, now, e => { if (!version(e, vid)) throw new Error('版が見つかりません'); e.current = vid; });
  const removeRecipe = (s, uid) => { const next = copy(s); next.recipes = next.recipes.filter(e => e.uid !== uid); return next; };

  const importedAt = e => e.versions.reduce((m, v) => v.vid === v.root && v.at > m ? v.at : m, '');

  /** バックアップとの統合。どちらかにしかない版と記録は両方残し、状態などは後で変えた方に合わせる */
  function merge(a, b) {
    const next = copy(a);
    for (const theirs of copy(b.recipes)) {
      const i = next.recipes.findIndex(e => e.uid === theirs.uid);
      if (i < 0) { next.recipes.push(theirs); continue; }
      const mine = next.recipes[i];
      const [newer, older] = theirs.updated_at > mine.updated_at ? [theirs, mine] : [mine, theirs];
      newer.versions = newer.versions.concat(older.versions.filter(v => !version(newer, v.vid))).sort((x, y) => x.at.localeCompare(y.at));
      for (const l of older.logs) {
        const same = newer.logs.find(x => x.lid === l.lid);
        if (!same) newer.logs.push(l);
        else if (l.at > same.at) Object.assign(same, l);
      }
      next.recipes[i] = newer;
    }
    return next;
  }

  /* 一覧と表示 ------------------------------------------------------------- */

  /** 料理名、材料名、タグで探す。新しく取り込んだ順 */
  function list(s, q = '') {
    const words = norm(q).split(/\s+/).filter(Boolean);
    return s.recipes.filter(e => {
      const r = recipeOf(e), text = norm([r.title, ...r.tags, ...r.ingredients.map(x => x.name)].join('\n'));
      return words.every(w => text.includes(w));
    }).sort((a, b) => importedAt(b).localeCompare(importedAt(a)));
  }

  /* メモとしての編集 -------------------------------------------------------
     材料や手順を普通の文章にして見せ、直した文章を元の形に戻す。
     直していない行は元のデータをそのまま使うので、見えていない項目も失わない。 */

  const amount = x => typeof x.amount !== 'number' ? '' : /さじ$/.test(x.unit) ? x.unit + x.amount : x.amount + x.unit;
  const servings = r => (typeof r.servings.amount === 'number' ? r.servings.amount : '') + (r.servings.unit || '');
  const stepFacts = s => [s.tool, s.heat, typeof s.temp_c === 'number' ? s.temp_c + '度' : '', typeof s.timer_min === 'number' ? s.timer_min + '分' : ''].filter(Boolean).join(' / ');
  const tidy = t => String(t).split('\n').map(l => l.trim()).filter(Boolean).join('\n');

  /** 例: 醤油 大さじ1.5 / 生鮭 320g(4切れ) / 塩 少々 */
  function ingredientLine(x) {
    const a = amount(x);
    return tidy(x.name + (a ? ' ' + a : '') + (x.note ? (a ? '(' + x.note + ')' : ' ' + x.note) : '')).replace(/\n/g, ' ');
  }
  const ingredientsText = r => GROUPS.map(g => {
    const items = r.ingredients.filter(x => x.group === g);
    return items.length ? '【' + g + '】\n' + items.map(ingredientLine).join('\n') : '';
  }).filter(Boolean).join('\n\n');
  const stepText = s => tidy([s.title, s.text, stepFacts(s)].join('\n'));
  const pointText = k => tidy([k.point, k.reason].join('\n'));
  const blocksText = (list, toText) => list.map(toText).join('\n\n');
  const shoppingText = r => r.ingredients.filter(x => x.group === '買い足し').map(ingredientLine).join('\n');

  /** 同じ文章になる元のデータがあれば取り出す(1つにつき1回) */
  function reuse(list, toText) {
    const rest = list.map(x => [toText(x), x]);
    return text => { const i = rest.findIndex(p => p[0] === text); return i < 0 ? null : rest.splice(i, 1)[0][1]; };
  }

  function parseIngredient(line) {
    const half = line.replace(/[\uff08\uff09\uff0e\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    const m = /^(.*\S)(?:\s*(大さじ|小さじ)\s*(\d+(?:\.\d+)?)|\s+(\d+(?:\.\d+)?)\s*(g|ml))\s*(?:\(([^()]*)\))?$/i.exec(half);
    if (m) return { name: m[1].trim(), amount: Number(m[3] || m[4]), unit: m[2] || m[5].toLowerCase(), note: (m[6] || '').trim() };
    // 「玉ねぎ 1個」「塩 少々」「酢 大さじ1/2」などは、書いたとおりに残す
    const [, name, note] = /^(\S+)\s*(.*)$/.exec(line);
    return { name, amount: null, unit: '', note };
  }

  /** 戻り値は {items} か {error} */
  function parseIngredients(text, old) {
    const same = Object.fromEntries(GROUPS.map(g => [g, reuse(old.filter(x => x.group === g), ingredientLine)]));
    const items = [];
    let group = GROUPS[0];
    for (const line of tidy(text).split('\n').filter(Boolean)) {
      const head = /^【(.*)】$/.exec(line);
      if (head) {
        group = head[1].trim();
        if (!GROUPS.includes(group)) return { error: '材料の見出し【' + group + '】は使えません。' + GROUPS.map(g => '【' + g + '】').join('') + 'のどれかにしてください' };
      } else items.push(same[group](line) || { group, ...parseIngredient(line) });
    }
    return { items };
  }

  /** 空の行で区切った文章を、かたまりごとに戻す。make には1行目と残りを渡す */
  function parseBlocks(text, old, toText, make) {
    const same = reuse(old, toText);
    return text.split(/\n\s*\n/).map(tidy).filter(Boolean).map(b => {
      const i = b.indexOf('\n');
      return same(b) || make(i < 0 ? b : b.slice(0, i), i < 0 ? '' : b.slice(i + 1));
    });
  }
  const newStep = (a, b) => ({ title: b ? a : '', text: b || a, tool: '', temp_c: null, heat: '', timer_min: null });
  const newPoint = (a, b) => ({ point: a, reason: b });

  /** レシピを編集用の文章にする */
  const toMemo = r => ({
    title: r.title, summary: r.summary || '', servings: servings(r), points: blocksText(r.key_points, pointText), ingredients: ingredientsText(r),
    steps: blocksText(r.steps, stepText), tips: r.tips.join('\n'), storage: r.storage || '', tags: r.tags.join(' '),
    chat_url: r.source.chat_url || '', chat_title: r.source.chat_title,
  });

  /** 編集した文章をレシピに戻す。{recipe} か {error}。触っていない欄は元のまま */
  function fromMemo(r, memo) {
    const was = toMemo(r), next = copy(r), changed = k => memo[k] !== was[k];
    if (!memo.title.trim()) return { error: '料理名を入れてください' };
    if (changed('title')) next.title = memo.title.trim();
    if (changed('summary')) next.summary = tidy(memo.summary);
    if (changed('servings')) {
      const t = memo.servings.normalize('NFKC').trim(), m = /^(\d+(?:\.\d+)?)(.*)$/.exec(t);
      Object.assign(next.servings, m ? { amount: Number(m[1]), unit: m[2].trim() } : { amount: null, unit: t });
    }
    if (changed('points')) next.key_points = parseBlocks(memo.points, next.key_points, pointText, newPoint);
    if (changed('ingredients')) {
      const p = parseIngredients(memo.ingredients, next.ingredients);
      if (p.error) return p;
      next.ingredients = p.items;
    }
    if (changed('steps')) next.steps = parseBlocks(memo.steps, next.steps, stepText, newStep);
    if (changed('tips')) next.tips = tidy(memo.tips).split('\n').filter(Boolean);
    if (changed('storage')) next.storage = tidy(memo.storage);
    if (changed('tags')) next.tags = memo.tags.split(/[\s、,]+/).filter(Boolean);
    if (changed('chat_url')) {
      next.source.chat_url = chatUrl(memo.chat_url);
      if (memo.chat_url.trim() && !next.source.chat_url) return { error: '元のチャットのURLは https://claude.ai/chat/ で始まるものを入れてください' };
    }
    if (changed('chat_title')) next.source.chat_title = memo.chat_title.trim();
    return { recipe: next };
  }

  /** 端末の時刻での日付 (YYYY-MM-DD) */
  const day = at => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };

  const api = { GROUPS, extract, validate, readSource, chatUrl, fixRequest, emptyState, openState, find, version, recipeOf, findSame, addRecipe, revise, edit, restore, removeRecipe, merge, list, amount, stepFacts, servings, shoppingText, toMemo, fromMemo, day, copy };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Core = api;
})(globalThis);
