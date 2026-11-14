"""Non-generative isolation prerequisites only; NEVER starts OpenClaw.

No sockets, external requests, application imports or inherited credentials.
Stops at the first denied prerequisite, without trying alternate mechanisms.
The only filesystem mount attempted is inside a verified distinct mount
namespace; no host mount is modified. Run with the already installed Python.
"""
import ctypes
import json
import os
import shutil
import subprocess
import sys
import tempfile

NAMES = ("user", "net", "mnt", "pid")


def child(root, parent):
    observed = {name: os.readlink("/proc/self/ns/" + name) for name in NAMES}
    distinct = {name: observed[name] != parent[name] for name in NAMES}
    print(json.dumps({"phase": "namespace_identity", "distinct": distinct}), flush=True)
    if not all(distinct.values()):
        return 11
    libc = ctypes.CDLL(None, use_errno=True)
    libc.mount.argtypes = [
        ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p,
        ctypes.c_ulong, ctypes.c_char_p,
    ]

    def mount(source, target, kind, flags, data, phase):
        if libc.mount(source, target, kind, flags, data) != 0:
            error = ctypes.get_errno()
            print(json.dumps({
                "phase": phase, "result": "blocked",
                "errno": error, "error": os.strerror(error),
            }), flush=True)
            return False
        return True

    if not mount(None, b"/", None, 16384 | 262144, None, "make_mounts_private"):
        return 10
    if not mount(b"tmpfs", root.encode(), b"tmpfs", 2 | 4,
                 b"size=4m,mode=0700", "temporary_tmpfs"):
        return 10
    with open(root + "/synthetic-marker", "w") as marker:
        marker.write("synthetic-only")
    try:
        os.chdir(root)
        os.chroot(".")
        os.chdir("/")
    except OSError as error:
        print(json.dumps({
            "phase": "temporary_chroot", "result": "blocked",
            "errno": error.errno, "error": os.strerror(error.errno),
        }), flush=True)
        return 10
    print(json.dumps({
        "phase": "temporary_chroot", "result": "pass",
        "rootEntries": os.listdir("/"),
        "hostWorkspaceVisible": os.path.exists("/home/runner/workspace"),
        "hostProcVisible": os.path.exists("/proc"),
        "hostHomeVisible": os.path.exists("/home/runner"),
        "completeRuntimeSandboxVerified": False,
    }), flush=True)
    return 0


def main():
    executable = shutil.which("unshare")
    if executable is None:
        print(json.dumps({"result": "blocked", "reason": "unshare_missing"}))
        return 12
    parent = {name: os.readlink("/proc/self/ns/" + name) for name in NAMES}
    root = tempfile.mkdtemp(prefix="nextform-openclaw-confinement-")
    identity = os.lstat(root)
    try:
        # Only this diagnostic's source is passed through stdin: no project
        # directory, shell environment, account file or credential is needed.
        with open(__file__, encoding="utf8") as source:
            program = source.read()
        result = subprocess.run([
            executable, "--user", "--net", "--mount", "--pid", "--fork",
            "--propagation", "unchanged", "--", sys.executable, "-I", "-",
            "--child", root, json.dumps(parent),
        ], input=program, env={"PATH": "/usr/bin:/bin"},
            capture_output=True, text=True, timeout=8)
        # Child output is fixed-schema metadata from the code above.
        print(result.stdout, end="")
        print(json.dumps({"probeExitCode": result.returncode}))
        return result.returncode
    finally:
        current = os.lstat(root)
        if (os.path.dirname(root) != tempfile.gettempdir()
                or not os.path.basename(root).startswith("nextform-openclaw-confinement-")
                or os.path.islink(root)
                or (identity.st_dev, identity.st_ino, identity.st_uid)
                != (current.st_dev, current.st_ino, current.st_uid)):
            raise RuntimeError("Temporary directory identity changed; cleanup refused")
        shutil.rmtree(root)


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--child":
        raise SystemExit(child(sys.argv[2], json.loads(sys.argv[3])))
    raise SystemExit(main())
