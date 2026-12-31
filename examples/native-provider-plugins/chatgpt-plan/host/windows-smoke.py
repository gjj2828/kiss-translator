"""Disposable Windows CI test; no actual login or network requests."""
import json
import struct
import subprocess
import sys
import uuid
import winreg
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

exe = Path(sys.argv[1]).resolve()
host = "com.kissnative.provider.chatgpt_plan"
origin = "chrome-extension://jfleaggnhnabelhgbjoljiimpmanafkd/"
paths = [
    rf"Software\Google\Chrome\NativeMessagingHosts\{host}",
    rf"Software\Microsoft\Edge\NativeMessagingHosts\{host}",
]
profile = uuid.uuid4().hex

def exchange(program, version=1, provider="chatgpt-plan"):
    msg = json.dumps({"protocolVersion":version,"providerId":provider,
                      "profile":profile,"method":"status","payload":{}}).encode()
    with subprocess.Popen([str(program),origin],stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE,stderr=subprocess.PIPE) as p:
        def read_reply():
            size = p.stdout.read(4)
            assert len(size)==4, "missing native frame header"
            n = struct.unpack("<I",size)[0]
            assert 0<n<=1024*1024
            return json.loads(p.stdout.read(n))
        with ThreadPoolExecutor(max_workers=1) as pool:
            p.stdin.write(struct.pack("<I",len(msg))+msg)
            p.stdin.flush()
            future=pool.submit(read_reply)
            try:
                result=future.result(timeout=15)
            except Exception:
                p.kill()
                raise
        p.stdin.close()
        assert p.wait(timeout=15)==0
        return result

subprocess.run([str(exe),"--install"],check=True,timeout=30)
try:
    installed = None
    for path in paths:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,path) as key:
            manifest_path = Path(winreg.QueryValueEx(key,"")[0])
        meta=json.loads(manifest_path.read_text(encoding="utf-8"))
        assert meta["name"]==host
        assert meta["type"]=="stdio"
        assert meta["allowed_origins"]==[origin]
        candidate=Path(meta["path"])
        assert candidate.is_file()
        if installed is not None: assert candidate==installed
        installed=candidate
    assert subprocess.run([str(installed),"chrome-extension://untrusted/"],capture_output=True,timeout=15).returncode!=0
    assert exchange(installed,2)["error"]["code"]=="INVALID_MESSAGE"
    assert exchange(installed,provider="other")["error"]["code"]=="INVALID_MESSAGE"
    status=exchange(installed)
    assert status["result"]["activeId"]==""
    assert status["result"]["profiles"]==[]
    assert status["result"]["noticeSeen"] is False
    print("PASS: actual registry entries, exact allowed origin, origin/protocol rejection, framed EXE status (empty profile)")
finally:
    subprocess.run([str(exe),"--uninstall"],check=True,timeout=30)
    for path in paths:
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER,path): pass
        except FileNotFoundError:
            continue
        raise AssertionError("registry entry not removed: "+path)
    print("PASS: actual host registration removed")
