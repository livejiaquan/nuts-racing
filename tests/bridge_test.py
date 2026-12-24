#!/usr/bin/env python3
"""橋接程式的測試（不需要 micro:bit、不需要裝 pyserial）：python3 tests/bridge_test.py

檢查四件事：檢查碼判斷、靜態檔與路徑檢查、沒資料時 SSE 會送 ping、瀏覽器關掉後 SSE 的執行緒會結束。
"""
import importlib.util, os, shutil, socket, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.dirname(HERE)
BRIDGE = os.path.join(GAME, "microbit程式", "橋接程式.py")
FAKE = os.path.join(HERE, "fake_serial")
fails = []

def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (("  " + str(detail)) if detail else ""))
    if not ok:
        fails.append(name)

# 1. 檢查碼：直接載入橋接程式的 valid()
sys.path.insert(0, FAKE)
spec = importlib.util.spec_from_file_location("bridge", BRIDGE)
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)
def line(roll, a, b):
    return "%d,%d,%d,%d" % (roll, a, b, (abs(roll) + a * 7 + b * 13) % 97)
check("檢查碼：正確的行會過", all(bridge.valid(line(r, a, b)) for r in (-90, -7, 0, 33, 90) for a in (0, 1) for b in (0, 1)))
check("檢查碼：改一個字就不過", not bridge.valid("12,1,0,20") and not bridge.valid("12,1,0") and not bridge.valid("1x,0,0,1") and not bridge.valid("12,2,0,26"))

# 2～4. 把橋接程式開起來測
SIB = os.path.join(os.path.dirname(GAME), os.path.basename(GAME) + "_traversal_test")
os.makedirs(SIB, exist_ok=True)
with open(os.path.join(SIB, "secret.txt"), "w") as f:
    f.write("secret\n")
proc = subprocess.Popen([sys.executable, BRIDGE], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env={**os.environ, "PYTHONPATH": FAKE})
try:
    for _ in range(50):
        try:
            socket.create_connection(("127.0.0.1", 9413), timeout=0.2).close(); break
        except OSError:
            time.sleep(0.1)

    def raw(path):
        s = socket.create_connection(("127.0.0.1", 9413), timeout=3)
        s.sendall(("GET %s HTTP/1.0\r\nHost: x\r\n\r\n" % path).encode())
        data = s.recv(300).decode("utf-8", "ignore"); s.close()
        return data.split("\r\n")[0]
    from urllib.parse import quote
    name = quote(os.path.basename(GAME))
    check("靜態檔：index.html 拿得到", "200" in raw("/index.html"))
    check("靜態檔：js/main.js 拿得到", "200" in raw("/js/main.js"))
    check("路徑檢查：隔壁同前綴的資料夾拿不到", "404" in raw("/../" + name + "_traversal_test/secret.txt"))
    check("路徑檢查：繞一圈回到遊戲資料夾仍然可以", "200" in raw("/../" + name + "/index.html"))
    check("/status 有回應", "200" in raw("/status"))

    s = socket.create_connection(("127.0.0.1", 9413), timeout=5)
    s.sendall(b"GET /tilt HTTP/1.0\r\nHost: x\r\n\r\n")
    t0 = time.time(); got = b""
    while time.time() - t0 < 2.6:
        try:
            got += s.recv(1024)
        except socket.timeout:
            break
    s.close()
    check("SSE：沒資料時每秒有 ping", got.count(b": ping") >= 2, "2.6 秒收到 %d 個" % got.count(b": ping"))

    def nthreads():
        if sys.platform == "darwin":
            out = subprocess.run(["ps", "-M", str(proc.pid)], capture_output=True, text=True).stdout
            return max(0, len(out.strip().splitlines()) - 1)
        if sys.platform.startswith("linux"):
            return len(os.listdir("/proc/%d/task" % proc.pid))
        return None
    time.sleep(2.5)
    base = nthreads()
    for _ in range(3):
        c = socket.create_connection(("127.0.0.1", 9413), timeout=5); c.sendall(b"GET /tilt HTTP/1.0\r\nHost: x\r\n\r\n"); time.sleep(0.3); c.close()
    time.sleep(2.5)
    after = nthreads()
    if base is None:
        print("SKIP SSE 執行緒數（這個作業系統沒寫量法）")
    else:
        check("SSE：連線關掉後執行緒會結束", after == base, "之前 %s、開關 3 次之後 %s" % (base, after))
finally:
    proc.terminate()
    try:
        proc.wait(3)
    except Exception:
        proc.kill()
    shutil.rmtree(SIB, ignore_errors=True)

print("\n%s" % ("全部通過" if not fails else "有 %d 項沒過：%s" % (len(fails), "、".join(fails))))
sys.exit(1 if fails else 0)
