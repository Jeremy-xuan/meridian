"""构建 worker 镜像时用：从钉钉官方 GitHub Release 下载指定版本的 dws，按 Dockerfile 里写死的 sha256 校验后装到 /usr/local/bin。

sha256 是 2026-12-14 从官方 checksums.txt 抄下来固定在 Dockerfile 里的：release 事后被改，校验也会失败。
"""
import hashlib
import io
import sys
import tarfile
import urllib.request

version, arch, want = sys.argv[1], sys.argv[2], sys.argv[3]
name = f"dws-linux-{arch}.tar.gz"
blob = urllib.request.urlopen(
    f"https://github.com/DingTalk-Real-AI/dingtalk-workspace-cli/releases/download/{version}/{name}", timeout=300).read()
got = hashlib.sha256(blob).hexdigest()
if got != want:
    sys.exit(f"{name} 校验失败：{got} != {want}")
with tarfile.open(fileobj=io.BytesIO(blob)) as tar:
    member = next(m for m in tar.getmembers() if m.isfile() and m.name.rsplit("/", 1)[-1] == "dws")
    with open("/usr/local/bin/dws", "wb") as out:
        out.write(tar.extractfile(member).read())
print(f"dws {version} ({arch}) 已安装，sha256 {got[:12]}")
