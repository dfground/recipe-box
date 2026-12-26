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
  const L = localStorage, F = window.fake = { calls: [], copied: '', clip: '', picked: null, failSave: false, night: NIGHT, awake: null };
  const saved = () => JSON.parse(L.saved || '{}');
  window.Android = {
    load: () => L.broken ? 'E' : L.main === undefined ? '0' : '1' + L.main,
    save: t => { if (F.failSave) return false; L.main = t; return true; },
    setAside: () => { const s = saved(); s['2026-01-0' + (Object.keys(s).length + 1) + '-10-20-30'] = L.main; L.saved = JSON.stringify(s); return true; },
    savedNames: () => Object.keys(saved()).sort().reverse().join(','), readSaved: n => saved()[n],
    takeShared: () => { const t = L.shared; delete L.shared; return t === undefined ? null : t; },
    setImporting: t => { F.importing = t; }, takePicked: () => F.picked, readClipboard: () => F.clip, copyText: t => { F.copied = t; },
    exportFile: n => { F.calls.push(['export', n]); return true; }, pickFile: () => { F.calls.push(['pick']); return true; },
    startTimer: (s, l) => { F.calls.push(['timer', s, l]); return true; }, openUrl: u => { F.calls.push(['url', u]); return true; },
    keepScreenOn: b => { F.awake = b; }, setRoute: r => { L.route = r; }, getRoute: () => L.route || '', isNight: () => F.night, getVersion: () => '1.0.0',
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
         "tips": ["塩分を見て減らす"], "storage": "冷蔵で2日", "constraint_check": {"ok": True, "notes": ["例外使用なし"]}}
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
        assert "1つ目" in fake("importing"); act("add"); act("next"); act("add"); assert fake("importing") is None; look("list"); assert [r["status"] for r in data()["recipes"]] == ["候補", "試作済み"]
        assert data()["recipes"][0]["versions"][0]["raw"] == J(dish())
        # 検索と絞り込み
        pg.fill("#q", "かぶ すーぷ"); assert pg.locator(".dish").count() == 1; pg.fill("#q", "")
        act("status", "候補"); assert pg.locator(".dish").count() == 1; act("status", ""); pg.select_option("#category", "汁物"); assert text(".dish b") == "スープ"
        pg.select_option("#category", ""); pg.select_option("#sort", "cooked"); pg.select_option("#sort", "new")
        # 表示、倍率、買い足し
        pg.click(".dish:has-text('テスト焼き')"); look("recipe")
        order = [text("body").index(x) for x in ("ポイント", "材料カブ", "作り方")]; assert order == sorted(order)
        assert "<b>印</b>" in text(), "取り込んだ文字をHTMLとして扱わない"
        act("scale", "1.5"); assert "480g" in text() and "手順中の分量、note、加熱時間、型の大きさは元の分量のまま" in text() and "6人分" in text(); look("scaled")
        act("scale", "other"); pg.fill("#scaleIn", "0"); act("scaleOk"); assert "0より大きく" in text("#ask"); pg.fill("#scaleIn", "0.75"); look("ask"); act("scaleOk"); assert "240g" in text() and "0.75倍" in text()
        act("copyBuy"); assert fake("copied") == "材料カブ 240g(元の分量で4切れ)"
        # 調理モード
        assert fake("awake") is False; act("cook"); assert fake("awake") is True and "1 / 2" in text(); look("cook")
        act("timer"); assert fake("calls")[-1] == ["timer", 480, "確認用の長い名前のテスト焼き 焼く"]
        pg.click("summary"); assert "240g" in text() and "元の分量のまま" in text(); act("cook", "1"); assert "240g" in text() and pg.locator('[data-act="timer"]').count() == 0; look("cook2")
        pg.reload(); assert "2 / 2" in text() and fake("awake") is True, "終了されても同じ手順に戻る"
        act("finish"); assert fake("awake") is False
        # 記録。保存に失敗したら画面のデータも変えない
        pg.fill('[data-log="changed"]', "塩を減らした"); pg.fill('[data-log="note"]', "よくできた\n次も作る"); look("log")
        pg.evaluate("fake.failSave = true"); act("saveLog"); assert "保存できませんでした" in text("#toast") and pg.input_value('[data-log="changed"]') == "塩を減らした"
        pg.evaluate("fake.failSave = false"); act("saveLog"); e = data()["recipes"][0]; assert e["status"] == "試作済み" and len(e["logs"]) == 1
        act("setStatus", "定番"); act("consult"); assert "塩を減らした" in fake("copied") and '"id": "test-dish"' in fake("copied")
        act("edit", "url"); pg.fill("#url", "claude.ai/x"); act("saveEdit"); assert "https://" in text("#errors"); pg.fill("#url", "https://claude.ai/chat/abc"); act("saveEdit"); act("openUrl"); assert fake("calls")[-1] == ["url", "https://claude.ai/chat/abc"]
        # 編集
        for part in ("basic", "points", "ingredients", "steps", "tips"):
            act("edit", part); look("edit_" + part); act("back"); assert pg.is_hidden("#ask")
        act("edit", "ingredients"); pg.fill('[data-path="ingredients.0.amount"]', "約1"); act("saveEdit"); assert "約1" in text("#errors") and pg.input_value('[data-path="ingredients.0.amount"]') == "約1"; look("edit_error")
        pg.fill('[data-path="ingredients.0.amount"]', "１．２"); act("addRow"); pg.fill('[data-path="ingredients.3.name"]', "材料D"); pg.fill('[data-path="ingredients.3.amount"]', "50"); pg.select_option('[data-path="ingredients.3.unit"]', "g")
        act("up", "ingredients.3"); act("del", "ingredients.0"); act("saveEdit")
        v = data()["recipes"][0]["versions"]; assert [x["name"] for x in v[-1]["recipe"]["ingredients"]] == ["材料カブ", "材料D", "材料C"] and len(v) == 2 and len(v[0]["recipe"]["ingredients"]) == 3
        act("edit", "tips"); pg.fill('[data-lines="tips"]', "一つ目\n\n二つ目"); act("back"); assert pg.is_visible("#ask"); act("ask", "no"); act("saveEdit"); assert data()["recipes"][0]["versions"][-1]["recipe"]["tips"] == ["一つ目", "二つ目"]
        # 改訂版。旧版、記録、状態、URLが残り、戻せる
        act("home"); clip(J(dish(title="改訂テスト"))); assert "同じidか料理名" in text(); look("same"); act("toChoice"); act("revise")
        e = data()["recipes"][0]; assert (e["status"], len(e["versions"]), len(e["logs"]), e["chat_url"], len(data()["recipes"])) == ("定番", 4, 1, "https://claude.ai/chat/abc", 2)
        assert "改訂テスト" in text("h1") and "まだ作っていません" in text(); look("revised")
        act("see", e["versions"][0]["vid"]); look("old"); act("restore"); assert "確認用の長い名前" in text("h1") and len(data()["recipes"][0]["versions"]) == 4
        act("home"); clip(J(dish())); act("next"); assert len(data()["recipes"]) == 2; clip(J(dish())); act("add"); assert len(data()["recipes"]) == 3
        # 共有。編集中なら先に聞く
        act("edit", "basic"); pg.fill('[data-path="title"]', "書きかけ"); pg.evaluate("localStorage.shared = " + json.dumps(J(dish(id="s", title="共有の料理")))); pg.evaluate("onNative('shared', '')")
        assert pg.is_visible("#ask"); act("ask", "no"); assert pg.input_value('[data-path="title"]') == "書きかけ"; assert pg.evaluate("appBack()") and pg.is_visible("#ask"); act("ask", "0")
        pg.evaluate("localStorage.shared = " + json.dumps(J(dish(id="s", title="共有の料理")))); pg.reload(); assert "共有の料理" in text("h1"); act("add"); assert len(data()["recipes"]) == 4
        act("remove"); look("ask2"); act("ask", "no"); assert len(data()["recipes"]) == 4; act("remove"); act("ask", "0"); assert len(data()["recipes"]) == 3
        # バックアップ: 書き出し、統合、置き換えと退避
        full = pg.evaluate("localStorage.main"); act("backup"); act("export"); assert fake("calls")[-1][0] == "export"; act("pick")
        def picked(t): pg.evaluate("t => { fake.picked = t; onNative('picked', 'ok') }", t)
        picked("{}"); assert "読み込めません" in text("#toast"); picked(full.replace('"schema":1', '"schema":9')); assert "アプリの更新が必要" in text("#toast"); assert pg.evaluate("localStorage.main") == full
        one = json.loads(full); one["recipes"] = one["recipes"][:1]; one["recipes"][0]["logs"] = []
        picked(json.dumps(one, ensure_ascii=False)); look("load"); act("merge"); assert len(data()["recipes"]) == 3 and len(data()["recipes"][0]["logs"]) == 1
        act("backup"); picked(json.dumps(one, ensure_ascii=False)); act("replace"); assert len(data()["recipes"]) == 3; act("ask", "0"); assert len(data()["recipes"]) == 1
        act("backup"); look("backup"); act("openSaved"); act("replace"); act("ask", "0"); assert data()["recipes"] == json.loads(full)["recipes"]
        assert pg.evaluate("appBack()") is False
        # 読めないデータは上書きしない。退避してから置き換えられる
        broken = full[:-9]; pg.evaluate("t => { localStorage.main = t; localStorage.shared = 'x' }", broken); pg.reload(); look("problem"); assert "読み込めません" in text("h1") and pg.evaluate("localStorage.main") == broken
        picked(full); assert pg.locator('[data-act="merge"]').count() == 0; act("replace"); act("ask", "0"); assert len(data()["recipes"]) == 3 and broken in json.loads(pg.evaluate("localStorage.saved")).values()
        pg.evaluate("fake.night = !fake.night; onNative('night', '')"); assert pg.evaluate("document.documentElement.classList.contains('night')") is (not night)
        assert not errs, (name, errs)
        print(name, "OK"); ctx.close()
    b.close()
