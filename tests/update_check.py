"""エミュレータで、前の版から上書き更新してもデータが残ることを確かめる。
実行: python3 tests/update_check.py 前の版.apk 新しい版.apk [画像の保存先]
adb root が使えるエミュレータ(google_apis)が1台つながっていること。アプリを入れ直すので実機では使わない。"""
import json, os, re, shlex, subprocess, sys, time
import xml.etree.ElementTree as ET

OLD, NEW = sys.argv[1:3]
OUT = sys.argv[3] if len(sys.argv) > 3 else None
PKG = "com.dfground.recipebox"
FILE = f"/data/data/{PKG}/files/recipes.json"
WAIT = int(os.environ.get("WAIT", "90"))

def adb(*a, check=True):
    r = subprocess.run(["adb", *a], capture_output=True, text=True, encoding="utf-8")
    if check and r.returncode: sys.exit(f"adb {a[0]} に失敗: {r.stdout}{r.stderr}")
    return r.stdout
def sh(cmd, check=True): return adb("shell", cmd, check=check)
def nodes():
    sh("rm -f /sdcard/w.xml; uiautomator dump /sdcard/w.xml", check=False)
    try: return [n.attrib for n in ET.fromstring(sh("cat /sdcard/w.xml", check=False)).iter("node")]
    except ET.ParseError: return []
def label(n): return n["text"] or n["content-desc"]
def until(what, fn):
    end = time.time() + WAIT
    while time.time() < end:
        v = fn()
        if v: return v
        time.sleep(1)
    print([label(n) for n in nodes() if label(n)]); shot("failed"); print("\n".join([l for l in sh("logcat -d", check=False).splitlines() if "recipebox" in l][-40:])); sys.exit("待っても出ない: " + what)
def shot(name):
    if OUT:
        with open(f"{OUT}/{name}.png", "wb") as f: f.write(subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout)
def see(text): return until(text, lambda: [n for n in nodes() if text in label(n)])[0]
def tap(*texts):
    """完全に一致する文字のボタンを押す"""
    n = until(" / ".join(texts), lambda: [n for n in nodes() if label(n) in texts])[-1]
    x0, y0, x1, y1 = map(int, re.findall(r"\d+", n["bounds"])); sh(f"input tap {(x0 + x1) // 2} {(y0 + y1) // 2}"); time.sleep(1)
def data():
    return json.loads(sh(f"cat {FILE}"))
def code(): return int(re.search(r"versionCode=(\d+)", sh(f"dumpsys package {PKG}")).group(1))
def share(r):
    text = "できました\n```json\n" + json.dumps(r, ensure_ascii=False) + "\n```"
    sh(f"am start -a android.intent.action.SEND -t text/plain -n {PKG}/.MainActivity --es android.intent.extra.TEXT {shlex.quote(text)}")
def dish(id, title):
    return {"format": "recipe-box", "version": 1, "id": id, "title": title, "summary": "", "category": "その他", "tags": [], "servings": {"amount": 2, "unit": "人分"},
            "time": {"work_min": None, "total_min": None}, "tested": "未試作", "key_points": [], "ingredients": [{"group": "買い足し", "name": "材料A", "amount": 100, "unit": "g", "note": ""}],
            "steps": [{"title": "手順その1", "text": "混ぜる。", "tool": "", "temp_c": None, "heat": "", "timer_min": 5}], "tips": [], "storage": "", "constraint_check": {"ok": True, "notes": []}}

adb("root", check=False); time.sleep(3); adb("wait-for-device")
sh("settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0")
adb("uninstall", PKG, check=False)

# 前の版: 共有から取り込み、記録も付ける
adb("install", OLD); before_code = code()
share(dish("update-a", "更新前の料理")); see("更新前の料理"); shot("1_import")
# 画面が作り直されても、取り込みの途中から続けられる
sh("settings put system font_scale 1.3; settings put global always_finish_activities 1"); sh("input keyevent HOME"); time.sleep(3)
sh(f"am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n {PKG}/.MainActivity"); see("更新前の料理")
sh("settings put global always_finish_activities 0; settings put system font_scale 1.0"); tap("保存する")
tap("記録する"); tap("保存する"); until("記録の保存", lambda: "recipes.json" in sh(f"ls /data/data/{PKG}/files") and data()["recipes"][0]["logs"])
before = data(); assert before["recipes"][0]["versions"][0]["raw"].startswith("{"), "元のJSON"

# 上書き更新
adb("install", "-r", NEW); after_code = code()
assert after_code > before_code, f"versionCode が増えていない: {before_code} から {after_code}"
sh(f"am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n {PKG}/.MainActivity"); see("更新前の料理"); shot("2_updated")
after = data(); assert after["recipes"][0]["logs"] == before["recipes"][0]["logs"] and after["recipes"][0]["uid"] == before["recipes"][0]["uid"], "更新後のデータが違う"
print(f"上書き更新 OK: versionCode {before_code} から {after_code}、レシピと調理記録が残った")

# 新しい版でも書き込める。起動中の共有も受け取れる
share(dish("update-b", "更新後の料理")); see("更新後の料理"); tap("保存する"); until("2件目の保存", lambda: len(data()["recipes"]) == 2)
print("起動中の共有と、更新後の保存 OK")

# 調理モードの消灯防止とタイマー
tap("調理を始める"); see("手順その1"); shot("3_cook")
assert "KEEP_SCREEN_ON" in sh("dumpsys window windows"), "消灯防止が効いていない"
sh("logcat -c", check=False); tap("5分のタイマーを始める"); time.sleep(5)
assert "android.intent.action.SET_TIMER" in sh("logcat -d -b all", check=False), "時計アプリを呼べていない"
print("消灯防止と、時計アプリの呼び出し OK"); shot("4_timer")
sh(f"am force-stop {PKG}"); sh(f"am start -n {PKG}/.MainActivity"); see("更新前の料理"); assert "KEEP_SCREEN_ON" not in sh("dumpsys window windows")

# 端末のファイルへの書き出し
sh("rm -f /sdcard/Download/recipe-box-*"); tap("バックアップ"); tap("ファイルに書き出す"); tap("SAVE", "Save", "保存")
name = until("書き出したファイル", lambda: sh("ls /sdcard/Download/ | grep recipe-box-", check=False).strip())
see("ファイルに書き出しました"); assert sh(f"cat /sdcard/Download/{name}") == sh(f"cat {FILE}"), "書き出した内容が違う"
print("ファイルへの書き出し OK:", name)
