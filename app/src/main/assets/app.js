/* 画面。データの操作は core.js、保存と端末の機能は MainActivity.java (window.Android) が受け持つ。
   画面に出す文字は必ず h() を通す(取り込んだJSONをHTMLとして動かさないため)。 */
(function () {
  'use strict';
  const C = window.Core, A = window.Android;
  const $ = id => document.getElementById(id);
  const app = $('app'), bar = $('bar'), ask = $('ask'), toast = $('toast');
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const now = () => new Date().toISOString();

  let state = null;     // 保存データ。読めなければ null のままにし、保存しない
  let problem = '';     // 読めなかった理由
  let route = { v: 'list' };
  let q = '';           // 検索の文字
  let queue = null;     // 取り込み中 {items, i, saved, text}
  let draft = null;     // 編集中の文章 (core.js の toMemo の形)
  let dirty = false;
  let picked = null;    // 読み込むバックアップ {state, name}
  let askActs = {};

  /* 共通 ------------------------------------------------------------------- */

  const btn = (act, text, cls = '', arg = '') => `<button class="${cls}" data-act="${act}" data-arg="${h(arg)}">${h(text)}</button>`;
  const top = (act, text, arg = '') => `<div class="row top">${btn(act, text, 'plain', arg)}</div>`;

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

  function go(next) {
    route = next;
    draft = null;
    dirty = false;
    // アプリが終了されたときに戻る画面。書きかけの画面はレシピの画面に戻す
    A.setRoute(next.uid ? JSON.stringify(here()) : '');
    render();
    window.scrollTo(0, 0);
  }

  /** 書きかけがあれば、捨ててよいか聞いてから進む */
  function leave(fn) {
    if (!dirty) return fn();
    confirmBox('書きかけの内容があります。保存せずに移動しますか?', [['保存せずに移動', 'red', () => { dirty = false; fn(); }]], '書き続ける');
  }

  const entry = () => C.find(state, route.uid);

  function render() {
    const page = pages[route.v]();
    app.innerHTML = page.html;
    app.className = page.bar ? 'bar' : '';
    bar.innerHTML = page.bar ? `<div>${page.bar}</div>` : '';
    bar.hidden = !page.bar;
    app.querySelectorAll('textarea[data-memo]').forEach(grow);
  }

  /* レシピの中身 ----------------------------------------------------------- */

  /** vid: 元のチャットを開くボタンを付ける版。取り込みの確認画面では付けない */
  function recipeHtml(r, vid) {
    const part = (title, body) => body ? `<section><h2>${title}</h2>${body}</section>` : '';
    const row = x => { const a = C.amount(x); return `<div class="ing"><span>${h(x.name)}</span><b>${h(a || x.note)}</b>${a && x.note ? `<small>${h(x.note)}</small>` : ''}</div>`; };
    const groups = C.GROUPS.map(g => {
      const items = r.ingredients.filter(x => x.group === g);
      return items.length ? `<div class="${g === '買い足し' ? 'buy' : ''}"><h3>${g}</h3>${items.map(row).join('')}</div>` : '';
    }).join('');
    const t = r.time, facts = [C.servings(r), typeof t.work_min === 'number' ? '作業' + t.work_min + '分' : '', typeof t.total_min === 'number' ? '合計' + t.total_min + '分' : ''].filter(Boolean).join(' / ');
    const step = (s, i) => `<div class="step">${s.title ? `<b>${i + 1}. ${h(s.title)}</b><div class="pre">${h(s.text)}</div>` : `<div class="pre">${i + 1}. ${h(s.text)}</div>`}<div class="sub">${h(C.stepFacts(s))}</div></div>`;
    const { chat_url: url, chat_title: chat } = C.readSource(r.source).source;
    return `<h1>${h(r.title)}</h1>${r.summary ? `<p class="pre">${h(r.summary)}</p>` : ''}${facts ? `<p class="sub">${h(facts)}</p>` : ''}
      ${part('ポイント', r.key_points.map(k => `<div class="step"><b>${h(k.point)}</b><div class="pre">${h(k.reason)}</div></div>`).join(''))}
      ${part('材料', groups)}${part('作り方', r.steps.map(step).join(''))}
      ${part('コツと保存', (r.tips.length ? `<ul>${r.tips.map(x => `<li>${h(x)}</li>`).join('')}</ul>` : '') + (r.storage ? `<p class="pre">保存: ${h(r.storage)}</p>` : ''))}
      ${part('元のチャット', (chat ? `<p>${h(chat)}</p>` : '') + (url ? vid ? btn('openChat', '元のチャットを開く', 'wide', vid) : `<p class="sub">${h(url)}</p>` : ''))}
      ${r.tags.length ? `<p class="tags">${r.tags.map(x => `<span class="tag">${h(x)}</span>`).join('')}</p>` : ''}`;
  }

  /* 画面 ------------------------------------------------------------------- */

  function dishes() {
    if (!state.recipes.length) return '<p>まだレシピがありません。Claudeのチャットでレシピをコピーし、下の「取り込む」を押してください。</p>';
    return C.list(state, q).map(e => {
      const r = C.recipeOf(e);
      return `<button class="dish" data-act="open" data-arg="${h(e.uid)}"><b>${h(r.title)}</b>${r.summary ? `<span class="sub">${h(r.summary)}</span>` : ''}</button>`;
    }).join('') || '<p>合うレシピがありません。</p>';
  }

  const pages = {
    problem: () => ({
      html: `<h1>データを読み込めません</h1><p>${h(problem)}。</p><p>元のデータを守るため、保存を止めています。下の「書き出す」で元のデータを保存してから、バックアップを読み込んでください。</p>
        ${btn('export', '今のデータをそのまま書き出す', 'wide')}${btn('pick', 'バックアップを読み込む', 'wide')}${savedList()}<p class="sub">版 ${h(A.getVersion())}</p>`,
    }),

    list: () => ({
      html: `<div class="row top"><h1>レシピ帖</h1>${btn('backup', 'バックアップ', 'small')}</div>
        <input id="q" type="search" placeholder="料理名、材料、タグで探す" aria-label="検索" value="${h(q)}"><div id="dishes">${dishes()}</div>`,
      bar: btn('import', '取り込む', 'main'),
    }),

    recipe: () => {
      const e = entry(), r = C.recipeOf(e), old = e.versions.filter(v => v.vid !== e.current).reverse();
      return {
        html: `${top('home', '一覧へ')}${recipeHtml(r, e.current)}
          <details><summary>その他</summary>${old.map(v => btn('see', '以前の内容 ' + verName(v), 'wide', v.vid)).join('')}${btn('remove', 'このレシピを削除', 'wide red')}</details>`,
        bar: (C.shoppingText(r) ? btn('copyBuy', '買い足しをコピー') : '') + btn('edit', '編集', 'main'),
      };
    },

    old: () => {
      const v = C.version(entry(), route.vid);
      return { html: `${top('open', '戻る', route.uid)}<p class="note">以前の内容です(${h(verName(v))})</p>${recipeHtml(v.recipe, v.vid)}`, bar: btn('restore', 'この内容に戻す', 'main', v.vid) };
    },

    /* 手書きのメモのように、1つの画面で全部を文章として直す */
    edit: () => {
      if (!draft) draft = C.toMemo(C.recipeOf(entry()));
      const line = (k, name) => `<label>${name}<input data-memo="${k}" value="${h(draft[k])}" autocomplete="off"></label>`;
      const area = (k, name, hint = '') => `<label>${name}${hint ? `<span class="sub">${hint}</span>` : ''}<textarea data-memo="${k}" rows="1">${h(draft[k])}</textarea></label>`;
      return {
        html: `${top('back', '戻る')}${route.error ? `<p class="note red" id="errors">${h(route.error)}</p>` : ''}${line('title', '料理名')}${area('summary', 'ひとこと')}${line('servings', '何人分')}
          ${area('points', 'ポイント', '1行目に要点、次の行に理由。間は1行空ける')}${area('ingredients', '材料', '1行に1つ。例: 醤油 大さじ1.5')}${area('steps', '作り方', '手順の間は1行空ける')}
          ${area('tips', 'コツ', '1行に1つ')}${area('storage', '保存')}${line('tags', 'タグ(空白で区切る)')}
          ${line('chat_url', '元のチャットのURL')}${line('chat_title', '元のチャットの題名')}`,
        bar: btn('saveEdit', '保存する', 'main'),
      };
    },

    paste: () => ({
      html: `${top('home', '一覧へ')}<h1>レシピを取り込む</h1>${btn('clip', 'クリップボードから取り込む', 'wide main')}
        <label>または、ここに貼り付け<textarea id="text" rows="8" autocomplete="off" spellcheck="false">${h(route.text)}</textarea></label>${btn('read', '貼り付けた内容を取り込む', 'wide')}
        <p class="sub">前後に文章が混じっていても、レシピの部分だけを取り出します。</p>`,
    }),

    check: checkPage,

    backup: () => ({
      html: `${top('home', '一覧へ')}<h1>バックアップ</h1><p>全部のレシピを1つのファイルにします。</p>
        ${state.recipes.length ? btn('export', 'ファイルに書き出す', 'wide main') : '<p class="sub">書き出すレシピがありません</p>'}${btn('pick', 'ファイルから読み込む', 'wide')}${savedList()}<p class="sub">版 ${h(A.getVersion())}</p>`,
    }),

    load: () => {
      const n = picked.state.recipes.length, days = picked.state.saved_at ? C.day(picked.state.saved_at) : '';
      return {
        html: `${top('home', 'やめる')}<h1>読み込み方を選ぶ</h1><p>${h(picked.name)}: ${n}件${days ? '(' + h(days) + '時点)' : ''}</p>
          ${state ? `<p>今のデータ: ${state.recipes.length}件</p>${btn('merge', '統合する', 'wide main')}<p class="sub">今のデータを残し、足りないレシピを加えます。</p>` : ''}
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
    const src = C.readSource(it.data.source);
    const body = many + '<p class="note">まだ保存していません。内容を確かめてください</p>'
      + (src.bad ? '<p class="note red">元のチャットのURLが https://claude.ai/chat/ で始まる正しいURLではないため、URLは取り込みません。更新の場合は、今のURLを残します</p>' : '') + recipeHtml(it.data);
    if (!same.length) return { html: body, bar: btn('next', skip) + btn('add', '保存する', 'main two') };
    return {
      html: body + `<section><h2>同じidか料理名のレシピがあります</h2>${same.map(e => `${btn('revise', '改訂版として更新', 'wide main', e.uid)}<p class="sub">「${h(C.recipeOf(e).title)}」を更新します。前の内容は残り、戻せます。</p>`).join('')}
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

  /** 入力欄を、中身が全部見える高さにする */
  function grow(t) {
    t.style.height = 'auto';
    t.style.height = t.scrollHeight + 2 + 'px';
  }

  function saveEdit() {
    const e = entry(), before = C.recipeOf(e), res = C.fromMemo(before, draft);
    if (res.error) { route.error = res.error; render(); return window.scrollTo(0, 0); }
    if (JSON.stringify(res.recipe) === JSON.stringify(before)) return go(here());
    if (save(C.edit(state, e.uid, res.recipe, '編集', now()))) { go(here()); say('保存しました'); }
  }

  /* ボタン ----------------------------------------------------------------- */

  const here = () => ({ v: 'recipe', uid: route.uid });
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
    open: uid => go({ v: 'recipe', uid }),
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

    copyBuy: () => copyText(C.shoppingText(C.recipeOf(entry())), '買い足しをコピーしました'),
    edit: () => go({ v: 'edit', uid: route.uid }),
    saveEdit,
    openChat: vid => { if (!A.openUrl(C.version(entry(), vid).recipe.source.chat_url)) say('チャットを開けませんでした'); },
    see: vid => go({ v: 'old', uid: route.uid, vid }),
    restore: vid => { if (save(C.restore(state, route.uid, vid, now()))) { go(here()); say('この内容に戻しました'); } },
    remove: () => {
      const e = entry();
      confirmBox(`「${C.recipeOf(e).title}」を削除しますか?元に戻せません。`, [['削除する', 'red', () => { if (save(C.removeRecipe(state, e.uid))) { go({ v: 'list' }); say('削除しました'); } }]]);
    },

    export: () => { if (!A.exportFile('recipe-box-' + C.day(now()) + '.json')) say('保存先を選ぶ画面を開けませんでした'); },
    pick: () => { if (!A.pickFile()) say('ファイルを選ぶ画面を開けませんでした'); },
    openSaved: n => openBackup(A.readSaved(n), savedName(n)),
    merge: () => { if (save(C.merge(state, picked.state))) { picked = null; go({ v: 'list' }); say('統合しました'); } },
    replace: () => confirmBox(`${state ? '今のデータ(' + state.recipes.length + '件)' : '読めない今のデータ'}を、読み込んだ${picked.state.recipes.length}件に全て入れ替えますか?\n今のデータは、先に端末内へ退避します。`, [['全て置き換える', 'red', () => {
      if (!A.setAside()) return say('今のデータを退避できないため、置き換えを中止しました');
      if (save(C.copy(picked.state))) { picked = null; problem = ''; go({ v: 'list' }); say('置き換えました。前のデータは「バックアップ」の画面から戻せます'); }
    }]]),
  };

  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-act]');
    if (b && !b.disabled) acts[b.dataset.act](b.dataset.arg);
  });

  document.addEventListener('input', ev => {
    const t = ev.target, d = t.dataset;
    if (t.id === 'q') { q = t.value; $('dishes').innerHTML = dishes(); return; }
    if (t.id === 'text') { route.text = t.value; return; }
    if (!d.memo) return;
    draft[d.memo] = t.value;
    if (t.matches('textarea')) grow(t);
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
    if (route.v === 'edit') acts.back();
    else if (route.v === 'old') go(here());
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
