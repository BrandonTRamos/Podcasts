"""Check the runner's single-architecture simulator executable without printing its entitlements."""
from pathlib import Path
import plistlib
import re
import subprocess
import sys


def has_app_id(executable, commands):
    # otool -l reports section offsets in bytes and sizes in hex.
    section = re.search(r"sectname __entitlements\s+segname __TEXT\s+addr \S+\s+size (0x[\da-fA-F]+)\s+offset (\d+)",
                        commands)
    if not section:
        return False
    with executable.open("rb") as binary:
        binary.seek(int(section[2]))
        payload = binary.read(int(section[1], 16)).rstrip(b"\0")
    identifier = plistlib.loads(payload).get("application-identifier", "")
    bundle = "com.brandontramos.tincan"
    return identifier == bundle or identifier.endswith("." + bundle)


if __name__ == "__main__":
    executable, mode = sys.argv[1:]
    commands = subprocess.check_output(["xcrun", "otool", "-l", executable], text=True)
    present = has_app_id(Path(executable), commands)
    print(f"Simulator {mode}: matching application-identifier={present}, DER section={'sectname __ents_der' in commands}")
    if mode == "adhoc" and not present:
        print("::warning::No matching XML application-identifier. Checking the real Keychain at runtime.")
