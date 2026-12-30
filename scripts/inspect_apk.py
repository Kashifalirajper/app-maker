"""Prints what a phone would see in an APK and saves its icon and splash. Usage: python inspect_apk.py <apk> <out dir>"""
import os, re, subprocess, sys, zipfile
apk, out = sys.argv[1:3]
sdk = os.path.join(os.environ["ANDROID_HOME"], "build-tools"); bt = os.path.join(sdk, sorted(os.listdir(sdk), key=lambda v: [int(x) for x in v.split(".")])[-1])
run = lambda *a: subprocess.run(a, capture_output=True, encoding="utf-8", errors="replace").stdout
badging = run(f"{bt}/aapt2.exe", "dump", "badging", apk)
print("\n".join(l for l in badging.splitlines() if re.match(r"package:|application-label|uses-permission|launchable|targetSdk|application:", l)))
print(run("java", "-jar", f"{bt}/lib/apksigner.jar", "verify", "-v", "--print-certs", apk)[:700])
os.makedirs(out, exist_ok=True); names = zipfile.ZipFile(apk).namelist()
print("assets:", [n for n in names if n.startswith("assets/")])
res = run(f"{bt}/aapt2.exe", "dump", "resources", apk)
for m in re.finditer(r"resource \S+ (\S*(?:ic_launcher|app_maker|logo|main_image|splash)\S*)\n((?:\s{6,}.*\n)+)", res):
    print(m[1], "|", " ; ".join(re.sub(r"\s+", " ", l).strip() for l in m[2].splitlines())[:300])
