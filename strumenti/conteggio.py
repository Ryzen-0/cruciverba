import json
from pathlib import Path

pool_dir = Path("./pool")
for p in sorted(pool_dir.glob("*.json")):
    data = json.loads(p.read_text(encoding="utf-8"))
    count = len(data) if isinstance(data, list) else len(data.get("parole", data))
    print(f"{p.name}: {count}")
