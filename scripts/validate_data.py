#!/usr/bin/env python3
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

STOP_PATTERNS = [
    r"\bмяс[аоуе]\b",
    r"\bкуриц[аыуе]\b",
    r"\bиндейк[аиуе]\b",
    r"\bговядин[аыуе]\b",
    r"\bсвинин[аыуе]\b",
    r"\bрыб[аыуе]\b",
    r"\bлосос[ьяю]\b",
    r"\bтунц[аеу]\b",
    r"\bтунец\b",
    r"\bсо[яюи]\b",
    r"\bсоев\w*",
    r"\bтофу\b",
    r"\bсейтан\w*",
    r"\bкартофел\w*",
    r"\bкартошк\w*",
    r"\bбатат\w*",
    r"\bпаст[аыуе]\b",
    r"\bмакарон\w*",
    r"\bперловк\w*",
    r"\bперлов\w*",
    r"\bсв[её]кл\w*",
    r"\bогур[ец]\w*",
    r"\bайсберг\w*",
    r"\bроман[оа]\b",
    r"\bкорн\b",
    r"\bмангольд\w*",
    r"\bорех\w*",
    r"\bминдал\w*",
    r"\bкешью\b",
    r"\bфундук\w*",
    r"\bарахис\w*",
    r"\bфисташ\w*",
    r"\bячнев\w*",
    r"\bтемпе\b",
    r"\bкревет\w*",
    r"\bморепродукт\w*",
    r"\bчили\b",
]


def load_data_via_node():
    script = """
    const fs = require('fs');
    const vm = require('vm');
    const code = fs.readFileSync('data.js', 'utf8');
    const sandbox = {};
    vm.createContext(sandbox);
    vm.runInContext(code + '; this.__OUT = { CATEGORIES, PRODUCT_CHIPS, DISHES, BASE_BASKET };', sandbox);
    console.log(JSON.stringify(sandbox.__OUT));
    """
    res = subprocess.run(
        ["node", "-e", script],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(res.stdout)


def main():
    errors = []
    data = load_data_via_node()
    categories = set(data["CATEGORIES"])
    chip_tags = {c["tag"] for c in data["PRODUCT_CHIPS"]}
    dishes = data["DISHES"]
    base_basket = data["BASE_BASKET"]

    lunches = [d for d in dishes if d["meal"] == "lunch"]
    dinners = [d for d in dishes if d["meal"] == "dinner"]
    salads = [d for d in dishes if d["meal"] == "salad"]

    if len(lunches) != 22 or len(dinners) != 24 or len(salads) != 14 or len(dishes) != 60:
        errors.append(
            f"Expected 22 lunches, 24 dinners, 14 salads (total 60); got {len(lunches)}/{len(dinners)}/{len(salads)} ({len(dishes)})"
        )

    seen_ids = set()
    key_units = {}
    key_cats = {}

    for d in dishes:
        if d["id"] in seen_ids:
            errors.append(f"Duplicate dish id: {d['id']}")
        seen_ids.add(d["id"])

        if d["flavor"] not in ("mild", "spiced"):
            errors.append(f"Invalid flavor in {d['id']}: {d['flavor']}")
        if d["method"] not in ("onepot", "pan", "oven", "nocook"):
            errors.append(f"Invalid method in {d['id']}: {d['method']}")
        if d["format"] not in ("hot", "soup", "bowl", "salad"):
            errors.append(f"Invalid format in {d['id']}: {d['format']}")

        for tag in d["productTags"]:
            if tag not in chip_tags:
                errors.append(f"Unknown productTag '{tag}' in {d['id']}")

        if not d["steps"]:
            errors.append(f"No steps in {d['id']}")

        for ing in d["ingredients"]:
            if ing["category"] not in categories:
                errors.append(f"Unknown category '{ing['category']}' in {d['id']} ({ing['key']})")
            if not isinstance(ing["d"], (int, float)) or not isinstance(ing["k"], (int, float)):
                errors.append(f"Invalid d/k numeric type in {d['id']} ({ing['key']})")
            if ing["d"] < 0 or ing["k"] < 0 or (ing["d"] + ing["k"]) <= 0:
                errors.append(f"Non-positive d+k in {d['id']} ({ing['key']})")

            k = ing["key"]
            if k in key_units and key_units[k] != ing["unit"]:
                errors.append(f"Unit mismatch for key '{k}': {key_units[k]} vs {ing['unit']} in {d['id']}")
            key_units[k] = ing["unit"]

            if k in key_cats and key_cats[k] != ing["category"]:
                errors.append(f"Category mismatch for key '{k}': {key_cats[k]} vs {ing['category']} in {d['id']}")
            key_cats[k] = ing["category"]

    for b in base_basket:
        if b["category"] not in categories:
            errors.append(f"Unknown category in BASE_BASKET: {b['category']}")
        if not isinstance(b["qty"], (int, float)) or b["qty"] <= 0:
            errors.append(f"Invalid qty in BASE_BASKET: {b['key']}")

    stop_hits = []
    for fname in ["index.html", "data.js", "app.js", "README.md"]:
        fpath = ROOT / fname
        if not fpath.exists():
            continue
        text = fpath.read_text(encoding="utf-8")
        for pat in STOP_PATTERNS:
            for m in re.finditer(pat, text, flags=re.IGNORECASE):
                stop_hits.append(f"{fname}: '{m.group(0)}' (pattern {pat})")

    if stop_hits:
        errors.append("Stop-list hits found:\n  " + "\n  ".join(stop_hits))

    if errors:
        print("FAIL:")
        for e in errors:
            print(" -", e)
        sys.exit(1)

    print(
        f"PASS: Lunches: {len(lunches)}, Dinners: {len(dinners)}, Salads: {len(salads)}, Total: {len(dishes)}"
    )
    print(f"Product chips: {len(chip_tags)}, Unique ingredient keys: {len(key_units)}, Base basket: {len(base_basket)}")
    print("Stop-list violations: 0")


if __name__ == "__main__":
    main()
