"""Create a stable, randomly generated local JWT secret; never overwrite .env."""
from pathlib import Path
import secrets

ROOT = Path(__file__).resolve().parent
target = ROOT / ".env"
if target.exists():
    print("Already has .env; unchanged. Keep the same JWT secret on restart.")
else:
    template = (ROOT / ".env.example").read_text(encoding="utf-8")
    value = template.replace("replace-with-generated-secret", secrets.token_urlsafe(48))
    try:
        with target.open("x", encoding="utf-8") as f:
            f.write(value)
    except FileExistsError:
        print("Already has .env; unchanged.")
    else:
        print("Created .env successfully. Never share it or commit it to Git.")
