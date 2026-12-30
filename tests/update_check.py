"""エミュレータで、前の版から上書き更新してもデータが残ることを確かめる。
実行: python3 tests/update_check.py 前の版.apk 新しい版.apk [画像の保存先]
adb root が使えるエミュレータが1台つながっていること。アプリを入れ直すので実機では使わない。"""
import json, os, re, shlex, subprocess, sys, time
import xml.etree.ElementTree as ET

OLD, NEW = sys.argv[1:3]
OUT = sys.argv[3] if len(sys.argv) > 3 else None
PKG = "com.dfground.recipebox"
FILE = f"/data/data/{PKG}/files/recipes.json"
CHAT = "https://claude.ai/chat/update-check"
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
def plain(d):
    """source 以外の内容。保存データの移行で source だけが付くため"""
    d = json.loads(json.dumps(d["recipes"]))
    for r in d:
        for v in r["versions"]: v["recipe"].pop("source", None)
    return d
def code(): return int(re.search(r"versionCode=(\d+)", sh(f"dumpsys package {PKG}")).group(1))
def share(r):
    text = "できました\n```json\n" + json.dumps(r, ensure_ascii=False) + "\n```"
    sh(f"am start -a android.intent.action.SEND -t text/plain -n {PKG}/.MainActivity --es android.intent.extra.TEXT {shlex.quote(text)}")
def dish(id, title):
    return {"format": "recipe-box", "version": 1, "id": id, "title": title, "summary": "", "category": "その他", "tags": [], "servings": {"amount": 2, "unit": "人分"},
            "time": {"work_min": None, "total_min": None}, "tested": "未試作", "key_points": [], "ingredients": [{"group": "買い足し", "name": "材料A", "amount": 100, "unit": "g", "note": ""}],
            "steps": [{"title": "手順その1", "text": "混ぜる。", "tool": "", "temp_c": None, "heat": "", "timer_min": 5}], "tips": [], "storage": "", "constraint_check": {"ok": True, "notes": []}, "source": {"chat_url": CHAT, "chat_title": "確認用のチャット"}}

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
until("1件目の保存", lambda: "recipes.json" in sh(f"ls /data/data/{PKG}/files") and data()["recipes"])
if [n for n in nodes() if label(n) == "記録する"]:  # 1.0.6 までは調理記録があった。画面からなくしても、データは残す
    tap("記録する"); tap("保存する"); until("記録の保存", lambda: data()["recipes"][0]["logs"]); print("前の版で調理記録も付けた")
before = data(); assert before["recipes"][0]["versions"][0]["raw"].startswith("{"), "元のJSON"

# 上書き更新
adb("install", "-r", NEW); after_code = code()
assert after_code > before_code, f"versionCode が増えていない: {before_code} から {after_code}"
sh(f"am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n {PKG}/.MainActivity"); see("更新前の料理"); shot("2_updated")
after = data(); assert plain(after) == plain(before), "更新後のデータが違う"
assert all(v["recipe"]["source"] == {"chat_url": CHAT, "chat_title": "確認用のチャット"} for r in after["recipes"] for v in r["versions"]), "元のチャットが引き継がれていない"
if before["schema"] < after["schema"]:
    kept = sh(f"cat /data/data/{PKG}/files/saved/*.json"); assert json.loads(kept) == before, "移行前のデータが退避されていない"; print(f"保存データの移行 OK: schema {before['schema']} から {after['schema']}、移行前のデータも退避")
print(f"上書き更新 OK: versionCode {before_code} から {after_code}、データが全て残った")

# 新しい版でも書き込める。起動中の共有も受け取れる
share(dish("update-b", "更新後の料理")); see("更新後の料理"); tap("保存する"); until("2件目の保存", lambda: len(data()["recipes"]) == 2)
print("起動中の共有と、更新後の保存 OK")


# 元のチャットを、端末の標準の方法で開く
for _ in range(8):
    ys = [list(map(int, re.findall(r"\d+", n["bounds"]))) for n in nodes() if label(n) == "元のチャットを開く"]
    if ys and ys[0][3] - ys[0][1] > 30 and ys[0][3] < 500: break  # 下のボタンの列に隠れない位置まで動かす
    sh("input swipe 160 420 160 160 300"); time.sleep(1)
print("https を開けるアプリ:", sh("cmd package query-activities --brief -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d " + CHAT, check=False).split())
tap("元のチャットを開く"); time.sleep(3)
acts = sh("dumpsys activity activities", check=False)
if not re.search(r"act=android\.intent\.action\.VIEW [^}]*dat=https://claude\.ai/", acts):
    keep = [l.strip() for l in acts.splitlines() if re.search(r"Intent \{|ResumedActivity|Hist ", l)]
    print("\n".join(keep[:20])); print("\n".join([l for l in sh("logcat -d", check=False).splitlines() if re.search("claude|recipebox|webview_shell", l)][-25:]))
    sys.exit(f"元のチャットを開く呼び出しがない: 画面 {[label(n) for n in nodes() if label(n)]}")
print("元のチャットを端末の標準の方法で開く OK"); shot("4_chat")
sh(f"am force-stop {PKG}"); sh(f"am start -n {PKG}/.MainActivity"); see("更新前の料理"); shot("3_list")

# 端末のファイルへの書き出し
sh("rm -f /sdcard/Download/recipe-box-*"); tap("バックアップ"); tap("ファイルに書き出す"); tap("SAVE", "Save", "保存")
name = until("書き出したファイル", lambda: sh("ls /sdcard/Download/ | grep recipe-box-", check=False).strip())
see("ファイルに書き出しました"); assert sh(f"cat /sdcard/Download/{name}") == sh(f"cat {FILE}"), "書き出した内容が違う"
print("ファイルへの書き出し OK:", name)
