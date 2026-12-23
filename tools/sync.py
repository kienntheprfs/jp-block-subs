#!/usr/bin/env python3
"""JP-BLOCK-SUBS working-tree sync over Tailscale SSH; no commits or ZIPs."""

from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

HOSTS = {
    "ubuntu": {"host": "qttho@ragchatbot", "root": "/home/qttho/jp-block-subs", "python": "python3"},
    "windows": {"host": "tk", "root": r"D:\jp-block-subs", "python": "python"},
}
EXCLUDED_PARTS = {".git", "node_modules", ".venv", "__pycache__"}


def git(root: Path, *args: str) -> str:
    return subprocess.check_output(
        ["git", "-C", str(root), *args], stderr=subprocess.PIPE
    ).decode("utf-8", errors="surrogateescape")


def repo_info(root: Path) -> dict:
    head = git(root, "rev-parse", "HEAD").strip()
    tracked = subprocess.check_output(
        ["git", "-C", str(root), "diff", "--name-only", "-z", "HEAD"]
    )
    untracked = subprocess.check_output(
        ["git", "-C", str(root), "ls-files", "--others", "--exclude-standard", "-z"]
    )
    paths = {
        os.fsdecode(item)
        for item in (tracked + untracked).split(b"\0")
        if item
    }
    return {"head": head, "paths": sorted(paths)}


def safe_path(root: Path, name: str) -> Path:
    rel = Path(name)
    if rel.is_absolute() or not rel.parts or any(
        part in ("..", *EXCLUDED_PARTS) for part in rel.parts
    ):
        raise ValueError(f"Refusing unsafe/ignored path: {name}")
    root = root.resolve()
    path = root / rel
    path.resolve().relative_to(root)
    current = path
    while current != root:
        if current.is_symlink():
            raise ValueError(f"Symlink sync is not supported: {name}")
        current = current.parent
    return path


def sha256_file(path: Path):
    if not path.exists():
        return None
    if not path.is_file():
        raise ValueError(f"Not a regular file: {path}")
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def rpc(root: Path, request: dict):
    op = request["op"]
    if op == "info":
        return repo_info(root)
    if op == "hash":
        return {name: sha256_file(safe_path(root, name)) for name in request["names"]}

    name = request["name"]
    path = safe_path(root, name)
    if op == "read":
        return None if not path.exists() else base64.b64encode(path.read_bytes()).decode("ascii")
    if op == "write":
        if git(root, "rev-parse", "HEAD").strip() != request["head"]:
            raise RuntimeError("Destination HEAD changed during sync")
        if sha256_file(path) != request["expected"]:
            raise RuntimeError(f"Destination changed during sync: {name}")
        encoded = request["data"]
        if encoded is None:
            if path.exists():
                path.unlink()
        else:
            content = base64.b64decode(encoded, validate=True)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        return sha256_file(path)
    raise ValueError(f"Unknown RPC operation: {op}")


def remote_call(side: str, request: dict):
    cfg = HOSTS[side]
    # The script is embedded for the short-lived remote RPC process; no remote install.
    script = base64.b64encode(Path(__file__).read_bytes()).decode("ascii")
    remote_code = (
        "import base64; "
        f"exec(compile(base64.b64decode('{script}'), '<jp-sync>', 'exec'))"
    )
    command = f"{cfg['python']} -c \"{remote_code}\" --rpc"
    result = subprocess.run(
        ["ssh", "-T", cfg["host"], command],
        input=json.dumps({"side": side, **request}).encode("utf-8"),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if result.returncode:
        detail = result.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"SSH {cfg['host']} failed: {detail or result.returncode}")
    return json.loads(result.stdout.decode("utf-8"))


def local_side() -> str:
    return "windows" if os.name == "nt" else "ubuntu"


def call(side: str, request: dict, local_root: Path):
    if side == local_side():
        return rpc(local_root, request)
    return remote_call(side, request)


def menu(title: str, options: list[str]) -> int:
    print(f"\n{title}")
    for index, option in enumerate(options, 1):
        print(f"  {index}. {option}")
    print("  0. Thoát")
    while True:
        choice = input("Chọn: ").strip()
        if choice == "0":
            return 0
        if choice.isdigit() and 1 <= int(choice) <= len(options):
            return int(choice)
        print("Lựa chọn không hợp lệ.")


def main():
    if "--rpc" in sys.argv:
        request = json.load(sys.stdin)
        side = request.pop("side")
        root = Path(HOSTS[side]["root"])
        print(json.dumps(rpc(root, request)))
        return

    here = local_side()
    local_root = Path(__file__).resolve().parent.parent
    print("JP-BLOCK-SUBS · Tailscale file sync")
    print(f"Máy hiện tại: {here} ({HOSTS[here]['host']})")

    while True:
        choice = menu("Chọn tác vụ", [
            "Ubuntu → Windows",
            "Windows → Ubuntu",
            "Kiểm tra kết nối và Git HEAD",
        ])
        if choice == 0:
            return

        ubuntu = call("ubuntu", {"op": "info"}, local_root)
        windows = call("windows", {"op": "info"}, local_root)
        print(f"Ubuntu  HEAD: {ubuntu['head'][:12]}")
        print(f"Windows HEAD: {windows['head'][:12]}")

        if ubuntu["head"] != windows["head"]:
            print("DỪNG: Git HEAD không giống nhau; không có file nào được ghi.")
            continue
        print("✓ Git HEAD khớp.")

        if choice == 3:
            print(f"Ubuntu thay đổi: {len(ubuntu['paths'])} file")
            print(f"Windows thay đổi: {len(windows['paths'])} file")
            continue

        source_side, dest_side = (
            ("ubuntu", "windows") if choice == 1 else ("windows", "ubuntu")
        )
        source = ubuntu if source_side == "ubuntu" else windows
        destination = windows if dest_side == "windows" else ubuntu
        names = source["paths"]
        if not names:
            print("Nguồn không có file modified/staged/untracked cần sync.")
            continue

        source_hashes = call(source_side, {"op": "hash", "names": names}, local_root)
        dest_hashes = call(dest_side, {"op": "hash", "names": names}, local_root)
        pending = [name for name in names if source_hashes[name] != dest_hashes[name]]
        if not pending:
            print("Hai bên đã giống nhau; không cần truyền file.")
            continue

        print("\nPreview:")
        for name in pending:
            action = "DELETE" if source_hashes[name] is None else "COPY  "
            warning = "  ⚠ đích cũng có thay đổi" if name in destination["paths"] else ""
            print(f"  {action} {name}{warning}")
        print(f"Tổng: {len(pending)} file khác nhau.")
        if input("Tiến hành? [y/N]: ").strip().lower() != "y":
            print("Đã hủy.")
            continue

        for name in pending:
            encoded = call(source_side, {"op": "read", "name": name}, local_root)
            source_digest = (
                None if encoded is None
                else hashlib.sha256(base64.b64decode(encoded)).hexdigest()
            )
            if source_digest != source_hashes[name]:
                raise RuntimeError(f"Nguồn thay đổi trong lúc sync: {name}")
            verified = call(dest_side, {
                "op": "write",
                "name": name,
                "data": encoded,
                "head": source["head"],
                "expected": dest_hashes[name],
            }, local_root)
            if verified != source_hashes[name]:
                raise RuntimeError(f"Checksum verify thất bại: {name}")
            print(f"  ✓ {name}")
        print(f"Hoàn tất: {len(pending)} file; SHA-256 đã xác minh.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"\nERROR: {error}", file=sys.stderr)
        sys.exit(1)
