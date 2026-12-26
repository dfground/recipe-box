/* 画面。データの操作は core.js、保存と端末の機能は MainActivity.java (window.Android) が受け持つ。
   画面に出す文字は必ず h() を通す(取り込んだJSONをHTMLとして動かさないため)。 */
(function () {
  'use strict';
  const C = window.Core, A = window.Android;
  const $ = id => document.getElementById(id);
  const app = $('app'), bar = $('bar'), ask = $('ask'), toast = $('toast');
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const now = () => new Date().toISOString();
  const today = () => C.day(now());

  let state = null;     // 保存データ。読めなければ null のままにし、保存しない
  let problem = '';     // 読めなかった理由
  let route = { v: 'list' };
  let filter = { q: '', status: '', category: '', sort: 'new' };
  let queue = null;     // 取り込み中 {items, i, saved, text}
  let draft = null;     // 編集中 {kind, ...}
  let dirty = false;
  let picked = null;    // 読み込むバックアップ {state, name}
  let askActs = {};

  /* 共通 ------------------------------------------------------------------- */

  const btn = (act, text, cls = '', arg = '') => `<button class="${cls}" data-act="${act}" data-arg="${h(arg)}">${h(text)}</button>`;
  const seg = (act, values, cur, name) => `<div class="seg" role="group" aria-label="${h(name)}">${values.map(([v, t]) => `<button data-act="${act}" data-arg="${h(v)}" aria-pressed="${v === cur}">${h(t)}</button>`).join('')}</div>`;
  const options = (list, cur) => list.map(([v, t]) => `<option value="${h(v)}"${v === cur ? ' selected' : ''}>${h(t)}</option>`).join('');
  const top = (act, text, arg = '', right = '') => `<div class="row top">${btn(act, text, 'plain', arg)}${right}</div>`;

  let toastTimer;
  function say(text) {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
  }

  /** 確認。buttons は [文字, 見た目, 実行すること]。最後に「やめる」が付く */
  function confirmBox(text, buttons, no = 'やめる') {
    askActs = {};
    ask.innerHTML = `<div><p class="pre">${h(text)}</p>${buttons.map(([t, cls, fn], i) => { askActs[i] = fn; return btn('ask', t, 'wide ' + cls, i); }).join('')}${btn('ask', no, 'wide', 'no')}</div>`;
    ask.hidden = false;
  }

  /** 保存できたときだけ、画面のデータを新しくする */
  function save(next) {
    next.saved_at = now();
    if (!A.save(JSON.stringify(next))) {
      say('保存できませんでした。端末の空き容量を確かめてください');
      return false;
    }
    state = next;
    return true;
  }

  function go(next, keepScroll) {
    route = next;
    draft = null;
    dirty = false;
    // アプリが終了されたときに戻る画面。書きかけの画面はレシピの画面に戻す
    A.setRoute(next.uid ? JSON.stringify(next.v === 'cook' ? next : here()) : '');
    render();
    if (!keepScroll) window.scrollTo(0, 0);
  }

  /** 書きかけがあれば、捨ててよいか聞いてから進む */
  function leave(fn) {
    if (!dirty) return fn();
    confirmBox('書きかけの内容があります。保存せずに移動しますか?', [['保存せずに移動', 'red', () => { dirty = false; fn(); }]], '書き続ける');
  }

  const entry = () => C.find(state, route.uid);
  const scaleOf = () => route.scale || 1;

  function render() {
    const page = pages[route.v]();
    app.innerHTML = page.html;
    app.className = page.bar ? 'bar' : '';
    bar.innerHTML = page.bar ? `<div>${page.bar}</div>` : '';
    bar.hidden = !page.bar;
    A.keepScreenOn(route.v === 'cook');
  }

  /* レシピの中身 ----------------------------------------------------------- */

  const SCALE_NOTE = '手順中の分量、note、加熱時間、型の大きさは元の分量のまま';

  function ingredientsHtml(r, scale, canCopy) {
    return C.GROUPS.map(g => {
      const items = r.ingredients.filter(x => x.group === g);
      if (!items.length) return '';
      const rows = items.map(x => `<div class="ing"><span>${h(x.name)}</span><b>${h(C.amount(x, scale) || (x.note ? '' : '適量'))}</b>${x.note ? `<small>${h(x.note)}</small>` : ''}</div>`).join('');
      return g === '買い足し' ? `<div class="buy"><h3>買い足し</h3>${rows}${canCopy ? btn('copyBuy', '買い足しをコピー', 'wide') : ''}</div>` : `<h3>${h(g)}</h3>${rows}`;
    }).join('');
  }

  function stepFacts(s) {
    return [s.tool, s.heat, typeof s.temp_c === 'number' ? s.temp_c + '度' : '', typeof s.timer_min === 'number' ? s.timer_min + '分' : ''].filter(Boolean).join(' / ');
  }

  /** tools: 編集や倍率のボタンを付ける */
  function recipeHtml(r, { scale = 1, tools = false, badge = '' } = {}) {
    const head = (title, part) => `<div class="row"><h2>${h(title)}</h2>${tools ? btn('edit', '編集', 'small', part) : ''}</div>`;
    const t = r.time, c = r.constraint_check;
    const facts = [C.servings(r, scale), typeof t.work_min === 'number' ? '作業' + t.work_min + '分' : '', typeof t.total_min === 'number' ? '合計' + t.total_min + '分' : ''].filter(Boolean).join(' / ');
    const quick = [0.5, 1, 1.5, 2];
    return `<h1>${h(r.title)}</h1>${r.summary ? `<p>${h(r.summary)}</p>` : ''}
      <p class="sub">${h(facts)}</p><p>${badge}<span class="tag">${h(r.category)}</span>${r.tags.map(x => `<span class="tag">${h(x)}</span>`).join('')}</p>
      ${tools ? btn('edit', '料理名、分類などを編集', 'small', 'basic') : ''}
      <section>${head('ポイント', 'points')}${r.key_points.map(k => `<div class="point"><b>${h(k.point)}</b>${h(k.reason)}</div>`).join('') || '<p class="sub">なし</p>'}</section>
      <section>${head('材料', 'ingredients')}
      ${tools ? seg('scale', quick.map(q => [String(q), q + '倍']).concat([['other', quick.includes(scale) ? '他' : scale + '倍']]), quick.includes(scale) ? String(scale) : 'other', '分量の倍率') : ''}
      ${scale !== 1 ? `<p class="note">${SCALE_NOTE}</p>` : ''}${ingredientsHtml(r, scale, tools)}</section>
      <section>${head('作り方', 'steps')}${r.steps.map((s, i) => `<div class="step"><b>${i + 1}. ${h(s.title)}</b><div class="pre">${h(s.text)}</div><div class="sub">${h(stepFacts(s))}</div></div>`).join('')}</section>
      <section>${head('コツと保存', 'tips')}${r.tips.length ? `<ul>${r.tips.map(x => `<li>${h(x)}</li>`).join('')}</ul>` : ''}<p>保存: ${h(r.storage || '記載なし')}</p>
      ${c ? `<p class="sub">条件の確認: ${c.ok === true ? '問題なし' : c.ok === false ? '合わない点あり' : '未確認'}${(c.notes || []).length ? '(' + h(c.notes.join('、')) + ')' : ''}</p>` : ''}</section>`;
  }

  const statusTag = e => `<span class="tag${e.status === '定番' ? ' fix' : ''}">${h(e.status)}</span>`;

  /* 画面 ------------------------------------------------------------------- */

  function dishes() {
    const found = C.list(state, filter);
    if (!state.recipes.length) return '<p>まだレシピがありません。Claudeのチャットでレシピをコピーし、下の「取り込む」を押してください。</p>';
    if (!found.length) return '<p>合うレシピがありません。</p>';
    return `<p class="sub">${found.length}件</p>` + found.map(e => {
      const r = C.recipeOf(e), last = C.lastCooked(e);
      return `<button class="dish" data-act="open" data-arg="${h(e.uid)}"><b>${h(r.title)}</b>${statusTag(e)}<span class="tag">${h(r.category)}</span><span class="sub">${last ? '最後に作った日 ' + h(last) : '調理記録なし'}</span></button>`;
    }).join('');
  }

  const pages = {
    problem: () => ({
      html: `<h1>データを読み込めません</h1><p>${h(problem)}。</p><p>元のデータを守るため、保存を止めています。下の「書き出す」で元のデータを保存してから、バックアップを読み込んでください。</p>
        ${btn('export', '今のデータをそのまま書き出す', 'wide')}${btn('pick', 'バックアップを読み込む', 'wide')}${savedList()}<p class="sub">版 ${h(A.getVersion())}</p>`,
    }),

    list: () => ({
      html: `<div class="row top"><h1>レシピ帖</h1>${btn('backup', 'バックアップ', 'small')}</div>
        <input id="q" type="search" placeholder="料理名、材料、タグで探す" aria-label="検索" value="${h(filter.q)}">
        ${seg('status', [['', '全て'], ...C.STATUSES.map(s => [s, s])], filter.status, '状態')}
        <div class="pair"><select id="category" aria-label="分類">${options([['', '全ての分類'], ...C.CATEGORIES.map(c => [c, c])], filter.category)}</select>
        <select id="sort" aria-label="並べ替え">${options([['new', '新しい順'], ['cooked', '最後に作った日順']], filter.sort)}</select></div>
        <div id="dishes">${dishes()}</div>`,
      bar: btn('import', '取り込む', 'main'),
    }),

    recipe: () => {
      const e = entry(), r = C.recipeOf(e), logs = C.logsNewFirst(e);
      return {
        html: `${top('home', '一覧へ')}${C.revisionUncooked(e) ? '<p class="note">この改訂版はまだ作っていません</p>' : ''}
          ${recipeHtml(r, { scale: scaleOf(), tools: true, badge: statusTag(e) })}
          <section><h2>状態</h2>${seg('setStatus', C.STATUSES.map(s => [s, s]), e.status, '状態')}</section>
          <section><h2>調理記録</h2>${logs.map(l => `<div class="log"><div class="row"><b class="grow">${h(l.date)}</b>${btn('log', '直す', 'small', l.lid)}</div>
            ${l.vid !== e.current ? `<p class="sub">${h(verName(C.version(e, l.vid)))}で作った記録</p>` : ''}${l.changed ? `<p class="pre">変えた点: ${h(l.changed)}</p>` : ''}${l.note ? `<p class="pre">感想: ${h(l.note)}</p>` : ''}</div>`).join('') || '<p class="sub">まだありません</p>'}
            ${btn('consult', 'Claudeに相談(コピー)', 'wide')}<p class="sub">今のレシピと調理記録をまとめてコピーします。チャットに貼って改良版を作れます。</p></section>
          <section><div class="row"><h2>元のチャット</h2>${btn('edit', '編集', 'small', 'url')}</div>${e.chat_url ? `<p class="sub">${h(e.chat_url)}</p>${btn('openUrl', 'チャットを開く', 'wide')}` : '<p class="sub">URLはまだありません</p>'}</section>
          <section><h2>版</h2>${[...e.versions].reverse().map(v => `<div class="log row"><span class="grow">${h(verName(v))}</span>${v.vid === e.current ? '<b>今の版</b>' : btn('see', '見る', 'small', v.vid)}</div>`).join('')}</section>
          <section>${btn('remove', 'このレシピを削除', 'wide red')}</section>`,
        bar: btn('log', '記録する') + btn('cook', '調理を始める', 'main two', 0),
      };
    },

    old: () => {
      const v = C.version(entry(), route.vid);
      return {
        html: `${top('open', '戻る', route.uid)}<p class="note">${h(verName(v))}の版を表示しています</p>${recipeHtml(v.recipe)}`,
        bar: btn('restore', 'この版に戻す', 'main', v.vid),
      };
    },

    cook: () => {
      const r = C.recipeOf(entry()), n = r.steps.length, i = Math.min(route.step, n - 1), s = r.steps[i], sc = scaleOf();
      return {
        html: `<div class="cook">${top('open', '調理をやめる', route.uid, `<b class="big">${i + 1} / ${n}</b>`)}
          <h1>${h(s.title)}</h1><p class="big">${h(stepFacts(s))}</p><p class="text pre">${h(s.text)}</p>
          ${s.timer_min > 0 ? btn('timer', s.timer_min + '分のタイマーを始める', 'wide', i) : ''}
          <details${route.open ? ' open' : ''}><summary>材料と分量${sc !== 1 ? '(' + sc + '倍)' : ''}</summary>${sc !== 1 ? `<p class="note">${SCALE_NOTE}</p>` : ''}${ingredientsHtml(r, sc)}</details></div>`,
        bar: (i ? btn('cook', '前へ', '', i - 1) : '<button disabled>前へ</button>') + (i < n - 1 ? btn('cook', '次へ', 'main two', i + 1) : btn('finish', '終わり', 'main two')),
      };
    },

    paste: () => ({
      html: `${top('home', '一覧へ')}<h1>レシピを取り込む</h1>${btn('clip', 'クリップボードから取り込む', 'wide main')}
        <label>または、ここに貼り付け<textarea id="text" rows="8" autocomplete="off" spellcheck="false">${h(route.text)}</textarea></label>${btn('read', '貼り付けた内容を取り込む', 'wide')}
        <p class="sub">前後に文章が混じっていても、レシピの部分だけを取り出します。</p>`,
    }),

    check: checkPage,
    edit: editPage,
    log: logPage,

    backup: () => ({
      html: `${top('home', '一覧へ')}<h1>バックアップ</h1><p>旧版と調理記録も含む、全データを1つのファイルにします。</p>
        ${state.recipes.length ? btn('export', 'ファイルに書き出す', 'wide main') : '<p class="sub">書き出すレシピがありません</p>'}${btn('pick', 'ファイルから読み込む', 'wide')}${savedList()}<p class="sub">版 ${h(A.getVersion())}</p>`,
    }),

    load: () => {
      const n = picked.state.recipes.length, days = picked.state.saved_at ? C.day(picked.state.saved_at) : '';
      return {
        html: `${top('home', 'やめる')}<h1>読み込み方を選ぶ</h1><p>${h(picked.name)}: ${n}件${days ? '(' + h(days) + '時点)' : ''}</p>
          ${state ? `<p>今のデータ: ${state.recipes.length}件</p>${btn('merge', '統合する', 'wide main')}<p class="sub">今のデータを残し、足りないレシピ、版、記録を加えます。</p>` : ''}
          ${btn('replace', '全て置き換える', 'wide red')}<p class="sub">今のデータを端末内に退避してから、読み込んだ内容に入れ替えます。</p>`,
      };
    },
  };

  const verName = v => v ? C.day(v.at) + ' ' + v.label : '';

  function savedList() {
    const names = A.savedNames().split(',').filter(Boolean);
    if (!names.length) return '';
    return `<section><h2>自動で退避したデータ</h2><p class="sub">置き換えの前に退避したものです。新しい5つまで残ります。</p>${names.map(n => btn('openSaved', savedName(n), 'wide', n)).join('')}</section>`;
  }
  const savedName = n => n.slice(0, 10) + ' ' + n.slice(11, 16).replace('-', ':') + ' の退避';

  /* 取り込み --------------------------------------------------------------- */

  function startImport(text) {
    const items = C.extract(text);
    if (!items.length) {
      go({ v: 'paste', text });
      return say(text.trim() ? 'レシピのJSONが見つかりません。コピーした範囲を確かめてください' : '内容が空です');
    }
    queue = { items, i: 0, saved: [] };
    A.setImporting(text);
    go({ v: 'check' });
  }

  function checkPage() {
    const { items, i } = queue, it = items[i];
    const many = items.length > 1 ? `<p class="sub">${i + 1}件目 / 全${items.length}件</p>` : '';
    const skip = i < items.length - 1 ? 'この件を中止' : '中止';
    const stop = (title, body, buttons) => ({ html: `${many}<h1>${title}</h1>${body}`, bar: buttons + btn('next', skip) });
    if (it.kind === 'backup') return stop('バックアップの内容です', '<p>レシピではなく、アプリ全体のバックアップです。ファイルとして保存し、「バックアップ」の画面から読み込んでください。</p>', '');
    const res = it.kind === 'broken' ? { newer: 0, errors: [it.error] } : C.validate(it.data);
    if (res.newer) return stop('アプリの更新が必要です', `<p>このレシピは新しい形式(version ${h(res.newer)})です。レシピ帖を最新版に更新してから取り込んでください。</p>`, '');
    if (res.errors.length) {
      queue.errors = res.errors;
      return stop('形式に誤りがあります', `<p>まだ保存していません。</p><ul>${res.errors.map(e => `<li>${h(e)}</li>`).join('')}</ul><p>下のボタンでコピーし、Claudeのチャットに貼ると直してもらえます。</p>`, btn('copyFix', 'Claudeに直してもらう文章をコピー', 'main two'));
    }
    const same = C.findSame(state, it.data);
    const body = many + '<p class="note">まだ保存していません。内容を確かめてください</p>' + recipeHtml(it.data);
    if (!same.length) return { html: body, bar: btn('next', skip) + btn('add', '保存する', 'main two') };
    return {
      html: body + `<section><h2>同じidか料理名のレシピがあります</h2>${same.map(e => `${btn('revise', '改訂版として更新', 'wide main', e.uid)}<p class="sub">「${h(C.recipeOf(e).title)}」を更新します。旧版、調理記録、状態は残ります。</p>`).join('')}
        ${btn('add', '別レシピとして追加', 'wide')}${btn('next', skip, 'wide')}</section>`,
      bar: btn('toChoice', '保存の方法を選ぶ', 'main'),
    };
  }

  function nextItem() {
    if (++queue.i < queue.items.length) return go({ v: 'check' });
    const saved = queue.saved;
    queue = null;
    A.setImporting(null);
    if (saved.length === 1) go({ v: 'recipe', uid: saved[0] });
    else go({ v: 'list' });
    if (saved.length) say(saved.length + '件を保存しました');
  }

  /* 編集 ------------------------------------------------------------------- */

  const PARTS = { basic: '料理名、分類など', points: 'ポイント', ingredients: '材料', steps: '作り方', tips: 'コツと保存', url: '元のチャットのURL' };
  const BLANK = {
    key_points: () => ({ point: '', reason: '' }),
    ingredients: () => ({ group: '買い足し', name: '', amount: null, unit: '', note: '' }),
    steps: () => ({ title: '', text: '', tool: '', temp_c: null, heat: '', timer_min: null }),
  };

  /** data-path の場所に入力を書き戻す。data-num は数値の欄 */
  const field = (label, path, value, attrs = '') => `<label>${h(label)}<input data-path="${path}" value="${h(value)}" ${attrs}></label>`;
  const numField = (label, path, value) => field(label, path, value, 'data-num inputmode="decimal" autocomplete="off"');
  const area = (label, path, value) => `<label>${h(label)}<textarea data-path="${path}">${h(value)}</textarea></label>`;
  const pick = (label, path, list, value) => `<label>${h(label)}<select data-path="${path}">${options(list, value)}</select></label>`;

  function rows(key, name, each) {
    const list = draft.r[key];
    return list.map((x, i) => `<div class="item">${each(x, key + '.' + i + '.', i)}<div class="row" style="margin-top:12px">
      <button class="small grow" data-act="up" data-arg="${key}.${i}"${i ? '' : ' disabled'}>上へ</button><button class="small grow" data-act="down" data-arg="${key}.${i}"${i < list.length - 1 ? '' : ' disabled'}>下へ</button>${btn('del', '削除', 'small red grow', key + '.' + i)}</div></div>`).join('') + btn('addRow', name + 'を足す', 'wide', key);
  }

  function editPage() {
    const part = route.part;
    if (!draft) draft = { r: C.copy(C.recipeOf(entry())), url: entry().chat_url, errors: [] };
    const r = draft.r;
    const body = {
      basic: () => field('料理名', 'title', r.title) + area('概要', 'summary', r.summary) + pick('分類', 'category', C.CATEGORIES.map(c => [c, c]), r.category)
        + `<label>タグ(1行に1つ)<textarea data-lines="tags">${h(r.tags.join('\n'))}</textarea></label>`
        + `<div class="pair">${numField('できあがり量', 'servings.amount', r.servings.amount)}${field('単位', 'servings.unit', r.servings.unit)}${numField('作業時間(分)', 'time.work_min', r.time.work_min)}${numField('合計時間(分)', 'time.total_min', r.time.total_min)}</div>`,
      points: () => rows('key_points', 'ポイント', (x, p) => area('ポイント', p + 'point', x.point) + area('根拠', p + 'reason', x.reason)),
      ingredients: () => rows('ingredients', '材料', (x, p) => `<div class="pair">${field('名前', p + 'name', x.name)}${pick('区分', p + 'group', C.GROUPS.map(g => [g, g]), x.group)}${numField('分量', p + 'amount', x.amount)}${pick('単位', p + 'unit', [['', 'なし'], ...C.UNITS.map(u => [u, u])], x.unit)}</div>${field('補足(個数、少々など)', p + 'note', x.note)}`),
      steps: () => rows('steps', '手順', (x, p, i) => `${field((i + 1) + '. 見出し', p + 'title', x.title)}${area('説明', p + 'text', x.text)}<div class="pair">${field('道具', p + 'tool', x.tool)}${field('火加減', p + 'heat', x.heat)}${numField('温度(度)', p + 'temp_c', x.temp_c)}${numField('タイマー(分)', p + 'timer_min', x.timer_min)}</div>`),
      tips: () => `<label>コツ(1行に1つ)<textarea data-lines="tips">${h(r.tips.join('\n'))}</textarea></label>` + area('保存', 'storage', r.storage),
      url: () => `<label>URL<textarea id="url" inputmode="url" autocomplete="off" spellcheck="false">${h(draft.url)}</textarea></label>`,
    }[part]();
    return {
      html: `${top('back', '戻る')}<h1>${h(PARTS[part])}</h1>${draft.errors.length ? `<div class="note red" id="errors"><ul>${draft.errors.map(e => `<li>${h(e)}</li>`).join('')}</ul></div>` : ''}${body}`,
      bar: btn('saveEdit', '保存する', 'main'),
    };
  }

  function setPath(o, path, v) {
    const keys = path.split('.'), last = keys.pop();
    keys.reduce((x, k) => x[k], o)[last] = v;
  }

  /** 数値の欄: 空なら null、数値なら数値。それ以外は文字のまま残し、検査で知らせる */
  function parseNum(t) {
    const v = t.normalize('NFKC').trim();
    return v === '' ? null : /^-?\d*\.?\d+$/.test(v) ? Number(v) : v;
  }

  function saveEdit() {
    const e = entry(), part = route.part;
    if (part === 'url') {
      const url = draft.url.trim();
      if (url && !/^https:\/\/\S+$/.test(url)) { draft.errors = ['https:// で始まるURLを1つだけ入れてください']; render(); return window.scrollTo(0, 0); }
      if (save(C.setUrl(state, e.uid, url, now()))) go({ v: 'recipe', uid: e.uid, scale: route.scale });
      return;
    }
    if (JSON.stringify(draft.r) === JSON.stringify(C.recipeOf(e))) return go({ v: 'recipe', uid: e.uid, scale: route.scale });
    const errors = C.validate(draft.r).errors.map(e => e.replace('不明ならnull', '不明なら空欄'));
    if (errors.length) { draft.errors = errors; render(); return window.scrollTo(0, 0); }
    if (save(C.edit(state, e.uid, draft.r, PARTS[part] + 'を編集', now()))) { go({ v: 'recipe', uid: e.uid, scale: route.scale }); say('保存しました。前の内容は「版」に残っています'); }
  }

  /* 調理記録 --------------------------------------------------------------- */

  function logPage() {
    const old = entry().logs.find(l => l.lid === route.lid);
    if (!draft) draft = { log: old ? { ...old } : { date: today(), changed: '', note: '' } };
    const l = draft.log;
    return {
      html: `${top('back', '戻る')}<h1>調理記録</h1><label>作った日<input type="date" data-log="date" value="${h(l.date)}"></label>
        <label>変えた点<textarea data-log="changed">${h(l.changed)}</textarea></label><label>感想<textarea data-log="note">${h(l.note)}</textarea></label>${old ? btn('removeLog', 'この記録を削除', 'wide red', l.lid) : ''}`,
      bar: btn('saveLog', '保存する', 'main'),
    };
  }

  /* ボタン ----------------------------------------------------------------- */

  const here = extra => ({ v: 'recipe', uid: route.uid, scale: route.scale, ...extra });
  const copyText = (text, done) => { A.copyText(text); say(done); };

  function openBackup(text, name) {
    const o = C.openState(text);
    if (o.error) return say('読み込めません。' + o.error);
    picked = { state: o.state, name };
    go({ v: 'load' });
  }

  const acts = {
    ask: i => { const fn = askActs[i]; ask.hidden = true; ask.innerHTML = ''; if (fn) fn(); },
    home: () => leave(() => { queue = null; A.setImporting(null); picked = null; go({ v: state ? 'list' : 'problem' }); }),
    back: () => leave(() => go(here())),
    open: uid => go({ v: 'recipe', uid, scale: uid === route.uid ? route.scale : 1 }),
    status: v => { filter.status = v; render(); },
    backup: () => go({ v: 'backup' }),

    import: () => go({ v: 'paste', text: '' }),
    clip: () => startImport(A.readClipboard()),
    read: () => startImport($('text').value),
    copyFix: () => copyText(C.fixRequest(queue.items[queue.i].raw, queue.errors), 'コピーしました。Claudeのチャットに貼ってください'),
    toChoice: () => app.lastElementChild.scrollIntoView(),
    next: nextItem,
    add: () => {
      const it = queue.items[queue.i], res = C.addRecipe(state, it.data, it.raw, now());
      if (save(res.state)) { queue.saved.push(res.uid); nextItem(); }
    },
    revise: uid => {
      const it = queue.items[queue.i];
      if (save(C.revise(state, uid, it.data, it.raw, now()))) { queue.saved.push(uid); nextItem(); }
    },

    scale: v => {
      if (v !== 'other') return go(here({ scale: Number(v) }), true);
      confirmBox('何倍にしますか?(0より大きく100以下)', [['この倍率にする', 'main', () => {}]]);
      ask.querySelector('p').insertAdjacentHTML('afterend', `<input id="scaleIn" inputmode="decimal" autocomplete="off" aria-label="倍率" value="${scaleOf()}"><p id="scaleErr" class="sub"></p>`);
      ask.querySelector('.main').dataset.act = 'scaleOk';
    },
    scaleOk: () => {
      const n = C.parseScale($('scaleIn').value);
      if (!n) { $('scaleErr').textContent = '0より大きく100以下の数を入れてください'; return; }
      acts.ask('no');
      go(here({ scale: n }), true);
    },
    copyBuy: () => copyText(C.shoppingText(C.recipeOf(entry()), scaleOf()), '買い足しをコピーしました'),
    setStatus: v => { if (save(C.setStatus(state, route.uid, v, now()))) go(here(), true); },
    consult: () => copyText(C.consultText(entry()), 'コピーしました。Claudeのチャットに貼ってください'),
    openUrl: () => { if (!A.openUrl(entry().chat_url)) say('URLを開けませんでした'); },
    see: vid => go({ v: 'old', uid: route.uid, scale: route.scale, vid }),
    restore: vid => { if (save(C.restore(state, route.uid, vid, now()))) { go(here()); say('この版に戻しました'); } },
    remove: () => {
      const e = entry();
      confirmBox(`「${C.recipeOf(e).title}」を削除しますか?\n旧版と調理記録${e.logs.length}件も消えます。元に戻せません。`, [['削除する', 'red', () => { if (save(C.removeRecipe(state, e.uid))) { go({ v: 'list' }); say('削除しました'); } }]]);
    },

    cook: i => go({ v: 'cook', uid: route.uid, scale: route.scale, step: Number(i), open: route.v === 'cook' && !!app.querySelector('details[open]') }),
    finish: () => go({ v: 'log', uid: route.uid, scale: route.scale }),
    timer: i => {
      const r = C.recipeOf(entry()), s = r.steps[i], sec = Math.max(1, Math.round(s.timer_min * 60));
      say(sec > 86400 ? '24時間を超えるタイマーは使えません' : A.startTimer(sec, r.title + ' ' + s.title) ? '時計アプリに' + s.timer_min + '分のタイマーを頼みました。通知で確かめてください' : '時計アプリを開けませんでした');
    },

    edit: part => go({ v: 'edit', uid: route.uid, scale: route.scale, part }),
    saveEdit,
    addRow: key => { draft.r[key].push(BLANK[key]()); dirty = true; render(); app.querySelectorAll('.item')[draft.r[key].length - 1].scrollIntoView(); },
    del: arg => { const [key, i] = arg.split('.'); draft.r[key].splice(i, 1); dirty = true; render(); },
    up: arg => move(arg, -1),
    down: arg => move(arg, 1),

    log: lid => go({ v: 'log', uid: route.uid, scale: route.scale, lid }),
    saveLog: () => {
      if (!/^\d{4}-\d\d-\d\d$/.test(draft.log.date)) return say('作った日を入れてください');
      if (save(C.putLog(state, route.uid, draft.log, now()))) { go(here()); say('記録しました'); }
    },
    removeLog: lid => confirmBox('この調理記録を削除しますか?元に戻せません。', [['削除する', 'red', () => { if (save(C.removeLog(state, route.uid, lid, now()))) go(here()); }]]),

    export: () => { if (!A.exportFile('recipe-box-' + today() + '.json')) say('保存先を選ぶ画面を開けませんでした'); },
    pick: () => { if (!A.pickFile()) say('ファイルを選ぶ画面を開けませんでした'); },
    openSaved: n => openBackup(A.readSaved(n), savedName(n)),
    merge: () => { if (save(C.merge(state, picked.state))) { picked = null; go({ v: 'list' }); say('統合しました'); } },
    replace: () => confirmBox(`${state ? '今のデータ(' + state.recipes.length + '件)' : '読めない今のデータ'}を、読み込んだ${picked.state.recipes.length}件に全て入れ替えますか?\n今のデータは、先に端末内へ退避します。`, [['全て置き換える', 'red', () => {
      if (!A.setAside()) return say('今のデータを退避できないため、置き換えを中止しました');
      if (save(C.copy(picked.state))) { picked = null; problem = ''; go({ v: 'list' }); say('置き換えました。前のデータは「バックアップ」の画面から戻せます'); }
    }]]),
  };

  function move(arg, d) {
    const [key, n] = arg.split('.'), list = draft.r[key], i = Number(n);
    list.splice(i + d, 0, list.splice(i, 1)[0]);
    dirty = true;
    render();
    app.querySelectorAll('.item')[i + d].scrollIntoView({ block: 'center' });
  }

  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-act]');
    if (b && !b.disabled) acts[b.dataset.act](b.dataset.arg);
  });

  document.addEventListener('input', ev => {
    const t = ev.target, d = t.dataset;
    if (t.id === 'q') { filter.q = t.value; $('dishes').innerHTML = dishes(); return; }
    if (t.id === 'text') { route.text = t.value; return; }
    if (t.id === 'category' || t.id === 'sort') { filter[t.id] = t.value; $('dishes').innerHTML = dishes(); return; }
    if (d.path) setPath(draft.r, d.path, 'num' in d ? parseNum(t.value) : t.value);
    else if (d.lines) draft.r[d.lines] = t.value.split('\n').map(x => x.trim()).filter(Boolean);
    else if (d.log) draft.log[d.log] = t.value;
    else if (t.id === 'url') draft.url = t.value;
    else return;
    dirty = true;
  });

  /* 端末からの呼び出し ----------------------------------------------------- */

  const night = () => document.documentElement.classList.toggle('night', A.isNight());

  function receiveShare() {
    const text = A.takeShared();
    if (text == null) return;
    if (!state) return say('データを読み込めないため、取り込めません');
    if (!text) return say('共有された文字がありません');
    leave(() => startImport(text));
  }

  window.onNative = (what, arg) => {
    if (what === 'night') night();
    else if (what === 'shared') receiveShare();
    else if (what === 'exported') say(arg ? 'ファイルに書き出しました' : '書き出せませんでした。別の場所を選んでください');
    else if (what === 'picked') {
      if (arg) openBackup(A.takePicked(), '選んだファイル'); else say('ファイルを読めませんでした');
    }
  };

  /** 端末の戻るボタン。戻る先があれば true */
  window.appBack = () => {
    if (!ask.hidden) { acts.ask('no'); return true; }
    if (route.v === 'list' || route.v === 'problem') return false;
    if (route.v === 'edit' || route.v === 'log') acts.back();
    else if (route.v === 'old' || route.v === 'cook') go(here());
    else acts.home();
    return true;
  };

  /* 起動 ------------------------------------------------------------------- */

  function start() {
    night();
    const text = A.load();
    if (text === '0') state = C.emptyState();
    else {
      const o = text[0] === '1' ? C.openState(text.slice(1)) : { error: '保存ファイルを開けません' };
      if (o.error) { problem = o.error; return go({ v: 'problem' }); }
      state = o.state;
      if (o.migrated && !(A.setAside() && save(o.state))) { state = null; problem = '新しい形式への変換を保存できません'; return go({ v: 'problem' }); }
    }
    let r = null;
    try { r = JSON.parse(A.getRoute()); } catch (e) { /* 前の画面の情報がなければ一覧から */ }
    go(r && C.find(state, r.uid) ? r : { v: 'list' });
    receiveShare();
  }
  start();
})();
