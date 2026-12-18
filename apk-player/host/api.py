import os, re, subprocess, tempfile, time, urllib.request
from pathlib import Path
from fastapi import FastAPI, UploadFile, File, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

TOKEN = os.environ.get("APP_ACCESS_TOKEN", "")
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")
ADB = os.environ.get("ADB", "adb")
SERIAL = os.environ.get("ANDROID_SERIAL", "emulator:5555")
GATEWAY = os.environ.get("GATEWAY_INTERNAL_URL", "http://gateway:8080")
ALLOWED_ORIGINS = [x.strip() for x in os.environ.get("CORS_ORIGINS", "").split(",") if x.strip()]
MAX_APK = 500 * 1024 * 1024

app = FastAPI(title="SASA APK Player Host", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_credentials=False,
                   allow_methods=["GET", "POST", "OPTIONS"], allow_headers=["Authorization", "Content-Type"])

def authorized(value: str | None) -> bool:
    return bool(TOKEN) and value == f"Bearer {TOKEN}"

def require_auth(value: str | None):
    if not authorized(value):
        raise HTTPException(status_code=401, detail="Unauthorized")

def run_adb(*args, timeout=30):
    return subprocess.run([ADB, *args], capture_output=True, text=True, timeout=timeout)

def adb_ready() -> bool:
    try:
        run_adb("connect", SERIAL, timeout=8)
        result = run_adb("devices", timeout=8)
        return any(line.split()[0] == SERIAL and len(line.split()) > 1 and line.split()[1] == "device"
                   for line in result.stdout.splitlines() if line.strip() and not line.startswith("List of"))
    except Exception:
        return False

def gateway_ready() -> bool:
    try:
        req = urllib.request.Request(GATEWAY + "/api/v1/emulator/status")
        with urllib.request.urlopen(req, timeout=4) as response:
            return response.status == 200
    except Exception:
        return False

@app.get("/api/config")
def config():
    return {"gatewayUrl": PUBLIC_URL}

@app.get("/api/health")
def health():
    adb_ok = adb_ready()
    gateway_ok = gateway_ready()
    return {
        "adb": {"connected": adb_ok, "message": "ADB connected" if adb_ok else "ADB device is not ready"},
        "gateway": {"connected": gateway_ok, "message": "WebRTC gateway ready" if gateway_ok else "WebRTC gateway is not ready"},
        "checkedAt": int(time.time())
    }

@app.api_route("/api/auth/check", methods=["GET", "POST"])
def auth_check(authorization: str | None = Header(default=None)):
    require_auth(authorization)
    return JSONResponse(status_code=204, content=None)

@app.post("/api/apk/install")
async def install_apk(apk: UploadFile = File(...), authorization: str | None = Header(default=None)):
    require_auth(authorization)
    filename = (apk.filename or "").replace("\\", "/").split("/")[-1]
    if not filename.lower().endswith(".apk"):
        raise HTTPException(status_code=400, detail="Only APK files are accepted")
    if not adb_ready():
        raise HTTPException(status_code=503, detail="Android Emulator is not connected to ADB")
    temp_path = None
    size = 0
    try:
        with tempfile.NamedTemporaryFile(prefix="sasa-", suffix=".apk", delete=False) as tmp:
            temp_path = tmp.name
            while True:
                chunk = await apk.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > MAX_APK:
                    raise HTTPException(status_code=413, detail="APK exceeds the 500 MB limit")
                tmp.write(chunk)
        result = run_adb("-s", SERIAL, "install", "-r", temp_path, timeout=240)
        if result.returncode != 0:
            raise HTTPException(status_code=422, detail=(result.stderr or result.stdout or "APK installation failed")[-1500:])
        package = ""
        try:
            meta = subprocess.run(["aapt", "dump", "badging", temp_path], capture_output=True, text=True, timeout=20)
            match = re.search(r"^package: name='([^']+)'", meta.stdout, re.M)
            package = match.group(1) if match else ""
        except Exception:
            pass
        launched = False
        if package:
            launch = run_adb("-s", SERIAL, "shell", "monkey", "-p", package, "1", timeout=20)
            launched = launch.returncode == 0
        return {"ok": True, "message": "تم تثبيت التطبيق وتشغيله." if launched else "تم تثبيت التطبيق بنجاح. افتحه من قائمة التطبيقات داخل المحاكي.", "package": package or None, "launched": launched, "bytes": size}
    finally:
        await apk.close()
        if temp_path:
            try:
                Path(temp_path).unlink(missing_ok=True)
            except Exception:
                pass

@app.get("/healthz")
def healthz():
    return {"ok": True}
