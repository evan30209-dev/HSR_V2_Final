"""Safely update only the Gemini settings in the existing local .env."""
import getpass
import os
import re
from pathlib import Path
from tempfile import NamedTemporaryFile
from gemini_service import DEFAULT_MODEL, model_name, ChatError

def main():
    path = Path(__file__).resolve().parent / ".env"
    if not path.is_file():
        print("ERROR: .env is missing. Do not overwrite your existing backend; check the folder.")
        return 1
    before = path.read_text(encoding="utf-8-sig")
    # Never echo the existing secret or write it to a command line.
    key = getpass.getpass("Gemini API key (hidden, press Enter): ").strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]{20,300}", key):
        print("ERROR: key missing or invalid characters. .env unchanged.")
        return 1
    model = input(f"Gemini model [Enter = {DEFAULT_MODEL}]: ").strip()
    try:
        model = model_name(model)
    except ChatError:
        print("ERROR: invalid model. .env unchanged.")
        return 1
    after = before
    for name, value in (("GEMINI_API_KEY", key), ("HSR_GEMINI_MODEL", model)):
        pattern = rf"(?m)^[ \t]*{name}[ \t]*=.*$"
        # Retain all other configuration and the JWT signing key.
        after, n = re.subn(pattern, lambda _: name + "=" + value, after)
        if not n:
            after = after.rstrip("\n") + "\n" + name + "=" + value + "\n"
    tmp = None
    try:
        with NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as f:
            tmp = Path(f.name)
            f.write(after)
        os.replace(tmp, path)
    finally:
        if tmp is not None and tmp.exists():
            tmp.unlink()
    print("GEMINI CONFIG: PASS. Existing DB and JWT settings preserved. Restart Waitress.")
    return 0

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("\nCancelled.")
        raise SystemExit(1)
