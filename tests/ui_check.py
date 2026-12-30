"""画面の確認。実行: python3 tests/ui_check.py [画像の保存先]
端末の機能(window.Android)を模したものに差し替え、エラー、見切れ、主な操作を見る。"""
import functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../app/src/main/assets")
OUT = sys.argv[1] if len(sys.argv) > 1 else None

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_port}/index.html"

# 保存先は再読み込みでも残るよう、テストの間だけ localStorage を使う
FAKE = """(() => {
  const L = localStorage, F = window.fake = { calls: [], copied: '', clip: '', picked: null, failSave: false, night: NIGHT };
  const saved = () => JSON.parse(L.saved || '{}');
  window.Android = {
    load: () => L.broken ? 'E' : L.main === undefined ? '0' : '1' + L.main,
    save: t => { if (F.failSave) return false; L.main = t; return true; },
    setAside: () => { const s = saved(); s['2026-01-0' + (Object.keys(s).length + 1) + '-10-20-30'] = L.main; L.saved = JSON.stringify(s); return true; },
    savedNames: () => Object.keys(saved()).sort().reverse().join(','), readSaved: n => saved()[n],
    takeShared: () => { const t = L.shared; delete L.shared; return t === undefined ? null : t; },
    setImporting: t => { F.importing = t; }, takePicked: () => F.picked, openUrl: u => { F.calls.push(['url', u]); return true; }, readClipboard: () => F.clip, copyText: t => { F.copied = t; },
    exportFile: n => { F.calls.push(['export', n]); return true; }, pickFile: () => { F.calls.push(['pick']); return true; },
    setRoute: r => { L.route = r; }, getRoute: () => L.route || '', isNight: () => F.night, getVersion: () => '1.0.0',
  };
})()"""

def dish(**over):
    r = {"format": "recipe-box", "version": 1, "id": "test-dish", "title": "確認用の長い名前のテスト焼き", "summary": "確認用の架空の料理", "category": "主菜",
         "tags": ["確認用", "グリル", "架空のタグ"], "servings": {"amount": 4, "unit": "人分"}, "time": {"work_min": 15, "total_min": 25}, "tested": "未試作",
         "key_points": [{"point": "たれは後でからめる", "reason": "先に塗ると、中が焼ける前に表面が焦げるため"}],
         "ingredients": [{"group": "調味料", "name": "調味料B", "amount": 1.5, "unit": "大さじ", "note": ""}, {"group": "買い足し", "name": "材料カブ", "amount": 320, "unit": "g", "note": "4切れ"},
                         {"group": "常備食材", "name": "材料C", "amount": None, "unit": "", "note": "少々"}],
         "steps": [{"title": "焼く", "text": "両面を焼く。<b>印</b>", "tool": "グリル", "temp_c": None, "heat": "中火", "timer_min": 8},
                   {"title": "混ぜる", "text": "たれを加え、全体を混ぜてからめる。", "tool": "", "temp_c": 180, "heat": "", "timer_min": None}],
         "tips": ["塩分を見て減らす"], "storage": "冷蔵で2日", "constraint_check": {"ok": True, "notes": ["例外使用なし"]}, "source": {"chat_url": None, "chat_title": ""}}
    return {**r, **over}
J = lambda r: json.dumps(r, ensure_ascii=False, indent=2)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
    for name, w, height, night in [("light", 360, 740, False), ("dark", 360, 640, True), ("wide", 800, 600, False)]:
        ctx = b.new_context(viewport={"width": w, "height": height}, has_touch=True, service_workers="block")
        ctx.add_init_script(FAKE.replace("NIGHT", json.dumps(night)))
        pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and "favicon" not in m.location.get("url", "") else None)
        act = lambda a, arg=None: pg.locator(f'[data-act="{a}"]' + ("" if arg is None else f'[data-arg="{arg}"]')).first.click()
        text = lambda sel="body": pg.inner_text(sel)
        fake = lambda k: pg.evaluate(f"fake.{k}")
        data = lambda: json.loads(pg.evaluate("localStorage.main"))
        def look(tag):
            over = pg.evaluate("""() => [...document.querySelectorAll('#app *,#bar *,#ask *')].filter(e => e.getClientRects().length && (e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1 || (e.matches('button') && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)))).map(e => e.outerHTML.slice(0, 90))""")
            assert not over, (name, tag, over)
            assert pg.evaluate("[...document.querySelectorAll('button')].filter(e => e.getClientRects().length).every(e => e.offsetHeight >= 48)"), (name, tag)
            assert not errs, (name, tag, errs)
            if OUT: pg.screenshot(path=f"{OUT}/{name}_{tag}.png", full_page=tag != "ask")
        def clip(t): act("import"); pg.evaluate("t => { fake.clip = t }", t); act("clip")

        pg.goto(URL); look("empty"); assert pg.evaluate("localStorage.main") is None
        # 取り込み: 見つからない、誤り、新しい形式
        act("import"); look("paste"); act("read"); assert "空です" in text("#toast")
        pg.fill("#text", "ただの文章"); act("read"); assert "見つかりません" in text("#toast") and pg.input_value("#text") == "ただの文章"
        bad = dish(); bad["steps"][0]["timer_min"] = "8-10"; bad["ingredients"][0]["amount"] = "約1"; del bad["tips"]
        act("home"); clip("作りました\n```json\n" + J(bad) + "\n```"); look("errors")
        assert pg.locator("li").count() == 3 and "8-10" in text() and pg.evaluate("localStorage.main") is None
        act("copyFix"); assert "8-10" in fake("copied") and "- 作り方(steps)の1番目" in fake("copied"); act("next")
        clip(J({"format": "recipe-box", "version": 2})); assert "アプリの更新が必要" in text(); act("next")
        # 正常。3件を順に処理し、途中の1件は誤り
        clip("1つ目 " + J(dish()) + " 2つ目 " + J(bad) + " 3つ目 " + J(dish(id="soup", title="スープ", category="汁物", tested="試作済み", tags=[])))
        assert "まだ保存していません" in text() and "1件目 / 全3件" in text() and pg.evaluate("localStorage.main") is None; look("preview")
        assert "1つ目" in fake("importing"); act("add"); act("next"); act("add"); assert fake("importing") is None; look("list"); assert len(data()["recipes"]) == 2
        assert data()["recipes"][0]["versions"][0]["raw"] == J(dish())
        # 検索
        pg.fill("#q", "かぶ すーぷ"); assert pg.locator(".dish").count() == 1; pg.fill("#q", "ない"); assert "合うレシピがありません" in text(); pg.fill("#q", "")
        # 表示と買い足し。メモなので、道具のボタンは置かない
        pg.click(".dish:has-text('テスト焼き')"); look("recipe")
        order = [text("body").index(x) for x in ("ポイント", "材料カブ", "作り方")]; assert order == sorted(order)
        assert "<b>印</b>" in text(), "取り込んだ文字をHTMLとして扱わない"
        assert not any(x in text() for x in ("タイマー", "調理を始める", "記録", "倍", "候補"))
        act("copyBuy"); assert fake("copied") == "材料カブ 320g(4切れ)"
        pg.reload(); assert "テスト焼き" in text("h1"), "終了されても同じレシピに戻る"
        # 編集: 1つの画面で文章として直す。何も変えなければ版を増やさない
        act("edit"); look("edit"); act("saveEdit"); assert len(data()["recipes"][0]["versions"]) == 1
        act("edit"); heights = "[...document.querySelectorAll('textarea')].every(t => t.scrollHeight <= t.clientHeight + 2)"; assert pg.evaluate(heights)
        pg.fill('[data-memo="ingredients"]', "【買い足し】\n材料カブ 320g(4切れ)\n玉ねぎ 1個\n\n【調味料】\n調味料B 大さじ2"); pg.fill('[data-memo="steps"]', pg.input_value('[data-memo="steps"]') + "\n\n皿に盛る。"); assert pg.evaluate(heights)
        pg.fill('[data-memo="title"]', " "); act("saveEdit"); assert "料理名を入れて" in text("#errors") and "玉ねぎ" in pg.input_value('[data-memo="ingredients"]'); look("edit_error")
        pg.fill('[data-memo="title"]', "直した料理"); act("back"); assert pg.is_visible("#ask"); look("ask"); act("ask", "no")
        pg.evaluate("fake.failSave = true"); act("saveEdit"); assert "保存できませんでした" in text("#toast") and pg.input_value('[data-memo="title"]') == "直した料理"; pg.evaluate("fake.failSave = false")
        act("saveEdit"); look("edited"); assert text("h1") == "直した料理" and "玉ねぎ" in text() and "大さじ2" in text() and "3. 皿に盛る。" in text()
        v = data()["recipes"][0]["versions"]; assert len(v) == 2 and v[1]["recipe"]["steps"][0] == dish()["steps"][0] and v[0]["recipe"] == dish()
        pg.click("summary"); look("more"); act("see"); look("old"); act("restore"); assert "確認用の長い名前" in text("h1") and len(data()["recipes"][0]["versions"]) == 2
        # 改訂版
        act("home"); clip(J(dish(title="改訂テスト"))); assert "同じidか料理名" in text(); look("same"); act("toChoice"); act("revise")
        assert "改訂テスト" in text("h1") and (len(data()["recipes"]), len(data()["recipes"][0]["versions"])) == (2, 3)
        act("home"); clip(J(dish(title="改訂テスト"))); act("next"); assert len(data()["recipes"]) == 2; clip(J(dish())); act("add"); assert len(data()["recipes"]) == 3
        # 元のチャット。URLがなければボタンを出さない
        A, B, open_chat = "https://claude.ai/chat/aaa-111", "https://claude.ai/chat/bbb-222", '[data-act="openChat"]'
        assert pg.locator(open_chat).count() == 0 and "元のチャット" not in text()
        act("edit"); pg.fill('[data-memo="chat_url"]', "https://claude.ai/share/x"); act("saveEdit"); assert "https://claude.ai/chat/ で始まる" in text("#errors")
        pg.fill('[data-memo="chat_url"]', A); act("saveEdit"); act("openChat"); assert fake("calls")[-1] == ["url", A]
        chat = lambda url, **k: dish(id="chat", title="チャット付きの料理", source={"chat_url": url, "chat_title": "長い題名のチャット<i>印</i>の相談と、その続きの確認"}, **k)
        act("home"); clip(J(chat(A))); assert "長い題名のチャット<i>" in text() and A in text() and pg.locator(open_chat).count() == 0; look("chat_preview"); act("add")
        assert "長い題名のチャット<i>" in text(); pg.locator(open_chat).scroll_into_view_if_needed(); look("chat"); act("openChat"); assert fake("calls")[-1] == ["url", A]
        now_ = lambda: next(x["recipe"]["source"] for r in data()["recipes"] for x in r["versions"] if x["vid"] == r["current"] and x["recipe"]["id"] == "chat")
        none = chat(None); del none["source"]
        act("home"); clip(J(none)); act("revise"); assert now_()["chat_url"] == A, "項目がなければ今のURLを残す"
        act("home"); clip(J(chat("https://example.com/x"))); assert "URLは取り込みません" in text(); look("chat_bad"); act("revise"); assert now_()["chat_url"] == A
        act("home"); clip(J(chat(B))); assert "URLは取り込みません" not in text(); act("revise"); act("openChat"); assert fake("calls")[-1] == ["url", B]
        pg.click("summary"); pg.locator('[data-act="see"]').last.click(); act("openChat"); assert fake("calls")[-1] == ["url", A], "旧版には旧版のURL"
        act("open"); act("edit"); pg.fill('[data-memo="chat_url"]', ""); act("saveEdit"); assert pg.locator(open_chat).count() == 0
        pg.click("summary"); act("remove"); act("ask", "0"); pg.click(".dish"); assert len(data()["recipes"]) == 3
        # 共有。編集中なら先に聞く
        act("edit"); pg.fill('[data-memo="title"]', "書きかけ"); pg.evaluate("localStorage.shared = " + json.dumps(J(dish(id="s", title="共有の料理")))); pg.evaluate("onNative('shared', '')")
        assert pg.is_visible("#ask"); act("ask", "no"); assert pg.input_value('[data-memo="title"]') == "書きかけ"; assert pg.evaluate("appBack()") and pg.is_visible("#ask"); act("ask", "0")
        pg.evaluate("localStorage.shared = " + json.dumps(J(dish(id="s", title="共有の料理")))); pg.reload(); assert "共有の料理" in text("h1"); act("add"); assert len(data()["recipes"]) == 4
        pg.click("summary"); act("remove"); look("ask2"); act("ask", "no"); assert len(data()["recipes"]) == 4; act("remove"); act("ask", "0"); assert len(data()["recipes"]) == 3
        # バックアップ: 書き出し、統合、置き換えと退避
        full = pg.evaluate("localStorage.main"); act("backup"); act("export"); assert fake("calls")[-1][0] == "export"; act("pick")
        def picked(t): pg.evaluate("t => { fake.picked = t; onNative('picked', 'ok') }", t)
        picked("{}"); assert "読み込めません" in text("#toast"); picked(full.replace('"schema":2', '"schema":9')); assert "アプリの更新が必要" in text("#toast"); assert pg.evaluate("localStorage.main") == full
        one = json.loads(full); one["recipes"] = one["recipes"][:1]; kept = json.loads(full); kept["recipes"][0]["logs"] = [{"lid": "l", "vid": "v", "date": "2026-01-01", "changed": "", "note": "旧", "at": "x"}]; pg.evaluate("t => { localStorage.main = t }", json.dumps(kept, ensure_ascii=False)); full = json.dumps(kept, ensure_ascii=False); pg.reload(); act("home") if pg.locator('[data-act="home"]').count() else None; act("backup")
        picked(json.dumps(one, ensure_ascii=False)); look("load"); act("merge"); assert len(data()["recipes"]) == 3 and len(data()["recipes"][0]["logs"]) == 1
        act("backup"); picked(json.dumps(one, ensure_ascii=False)); act("replace"); assert len(data()["recipes"]) == 3; act("ask", "0"); assert len(data()["recipes"]) == 1
        act("backup"); look("backup"); act("openSaved"); act("replace"); act("ask", "0"); assert data()["recipes"] == json.loads(full)["recipes"]
        assert pg.evaluate("appBack()") is False
        # 1.0.8 までのデータ。退避してから新しい形で保存し、手入力のURLも使える
        old = json.loads(full); old["schema"] = 1; old["recipes"][0]["chat_url"] = B
        for r in old["recipes"]:
            for v in r["versions"]: v["recipe"].pop("source")
        before = json.dumps(old, ensure_ascii=False); pg.evaluate("t => { localStorage.main = t; localStorage.saved = '{}'; localStorage.route = '' }", before); pg.reload()
        assert data()["schema"] == 2 and len(data()["recipes"]) == 3 and list(json.loads(pg.evaluate("localStorage.saved")).values()) == [before]
        assert all(v["recipe"]["source"]["chat_url"] == B for v in data()["recipes"][0]["versions"]); picked(before); act("merge"); assert len(data()["recipes"]) == 3
        # 読めないデータは上書きしない。退避してから置き換えられる
        broken = full[:-9]; pg.evaluate("t => { localStorage.main = t; localStorage.shared = 'x' }", broken); pg.reload(); look("problem"); assert "読み込めません" in text("h1") and pg.evaluate("localStorage.main") == broken
        picked(full); assert pg.locator('[data-act="merge"]').count() == 0; act("replace"); act("ask", "0"); assert len(data()["recipes"]) == 3 and broken in json.loads(pg.evaluate("localStorage.saved")).values()
        pg.evaluate("fake.night = !fake.night; onNative('night', '')"); assert pg.evaluate("document.documentElement.classList.contains('night')") is (not night)
        assert not errs, (name, errs)
        print(name, "OK"); ctx.close()
    b.close()
