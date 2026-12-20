"""Build a read-only, dated DUSIB snapshot. Never store raw profiles or contact fields."""

import argparse
import json
import math
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

from bs4 import BeautifulSoup


SOURCE = "https://delhishelterboard.in/occupancy-report/"
OUTPUT = Path(__file__).resolve().parents[1] / "web/public/directory.json"

# Keep these codes searchable, but withhold pins pending a new location review.
# Five are just outside the reference Delhi polygon. The others conflict with
# the locality or district (e.g. 248 is far south of the Tilak Nagar cluster).
REVIEW = {"019", "064", "141", "205", "213",
          "005", "022", "630", "080", "201", "248"}


def fetch(path, timeout=15):
    request = Request(SOURCE + path, headers={"User-Agent": "Panaah/1.0 (Delhi shelter directory snapshot)"})
    with urlopen(request, timeout=timeout) as response:
        data = response.read(4_000_001)
        if len(data) > 4_000_000:
            raise ValueError("Oversized report")
        return data


def clean(value):
    text = " ".join(value.split())
    if re.search(r"@|(?:\d[\s-]*){9}", text):
        raise ValueError("Possible contact information in public field")
    return text


def parse_report(html):
    soup = BeautifulSoup(html, "html.parser")
    rows = soup.find_all("tr")
    dates, entries, seen = [], [], set()
    group = ""
    paired = False
    for row in rows:
        cells = row.find_all(["td", "th"], recursive=False)
        values = [cell.get_text(" ", strip=True) for cell in cells]
        if values[:2] == ["S.No.", "NS Code"]:
            if dates or values[3] != "Capacity":
                raise ValueError("Unexpected column headers")
            dates = [datetime.strptime(d, "%d/%m/%Y").date().isoformat() for d in values[4:]]
            if not dates or dates != sorted(set(dates)):
                raise ValueError("Duplicate or unordered dates")
        elif dates and not paired:
            if values != ["Day", "Night"] * len(dates):
                raise ValueError("Unexpected occupancy headings")
            paired = True
        elif len(cells) == 1:
            group = clean(values[0]).title()
            if group == "Rcc Building":
                group = "RCC building"
        elif row.select_one('a[href*="ns-detail.php?nsid="]'):
            if not paired or len(values) != 4 + len(dates) * 2 or not group:
                raise ValueError("Unrecognized report format")
            code = values[1]
            link = row.select_one('a[href*="ns-detail.php?nsid="]')["href"]
            if not code.isdigit() or int(code) in seen or link != f"ns-detail.php?nsid={int(code)}":
                raise ValueError("Duplicate or invalid site ID")
            seen.add(int(code))
            capacity = 0 if values[3] == "NA" else int(values[3])
            counts = [None if n == "NA" else int(n) for n in values[4:]]
            if any(n is not None and not 0 <= n <= 100000 for n in counts + [capacity]):
                raise ValueError("Invalid count")
            name = clean(cells[2].find("a").get_text(" ", strip=True))
            if not name:
                raise ValueError("Missing shelter location")
            entries.append(dict(code=code, name=name, type=group,
                                capacity=capacity or None, days=counts[::2], nights=counts[1::2]))
    if not entries:
        raise ValueError("Empty report")
    return dates, entries


def current(html, expected=383):
    dates, sites = parse_report(html)
    if len(sites) != expected:
        raise ValueError("Review changed report size")
    for index in reversed(range(len(dates))):
        for column in ("nights", "days"):
            if any(s[column][index] is not None for s in sites):
                for site in sites:
                    site["occupied"] = site[column][index]
                    del site["days"]
                    site["nights"] = site["nights"][:index+1][-7:]
                return dict(date=dates[index], period=column[:-1], dates=dates[:index+1][-7:], sites=sites)
    raise ValueError("No observations")


def handler(event, context):
    return current(fetch("", timeout=5))


def position(lat, lon):
    if not lat or not lon:
        return {"quality": "missing"}
    try:
        lat, lon = float(lat), float(lon)
    except ValueError:
        return {"quality": "invalid"}
    for y, x, quality in [(lat, lon, "reported"), (lon, lat, "reversed")]:
        if math.isfinite(y) and math.isfinite(x) and 28.40 <= y <= 28.89 and 76.83 <= x <= 77.36:
            return {"lat": round(y, 6), "lon": round(x, 6), "quality": quality}
    return {"quality": "invalid"}


def profile(code, html):
    text = html.decode("utf-8", errors="replace")
    soup = BeautifulSoup(text, "html.parser")
    fields = {}
    for row in soup.select("tr"):
        cells = row.find_all("td", recursive=False)
        if len(cells) == 2:
            key = cells[0].get_text(strip=True)
            if key in {"NS Code", "Purpose", "Revenue Dist Name"}:
                fields[key] = clean(cells[1].get_text(" ", strip=True))
    if int(fields.get("NS Code", "-1")) != int(code):
        raise ValueError("Mismatched profile")
    coords = dict(re.findall(r"\bvar\s+(lat|lng)\s*=\s*([^;]*);", text))
    result = position(coords.get("lat", "").strip(), coords.get("lng", "").strip())
    for key, label in [("district", "Revenue Dist Name"), ("purpose", "Purpose")]:
        if fields.get(label) not in (None, "", "NA", "-"):
            result[key] = fields[label]
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, help="Optional directory for sanitized profile fields only")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--expected", type=int, default=383, help="Safety check for incomplete reports")
    args = parser.parse_args()
    if args.cache:
        args.cache.mkdir(exist_ok=True, parents=True)
    retrieved = datetime.now(timezone.utc).isoformat(timespec="seconds")
    dates, sites = parse_report(fetch(""))
    if len(sites) != args.expected:
        raise ValueError(f"Review new directory size before importing: {len(sites)}")

    def details(site):
        code = site["code"]
        path = args.cache / (code + ".json") if args.cache else None
        if path and path.exists():
            return json.loads(path.read_text())
        time.sleep(0.55)
        try:
            info = profile(code, fetch(f"ns-detail.php?nsid={int(code)}"))
        except (OSError, ValueError) as error:
            print(f"{code}: profile unavailable ({type(error).__name__})")
            return {"quality": "unavailable"}
        if path:
            path.write_text(json.dumps(info))
        return info

    with ThreadPoolExecutor(max_workers=3) as pool:
        for site, info in zip(sites, pool.map(details, sites)):
            site.update(info)
    if any(site["quality"] == "unavailable" for site in sites):
        raise ValueError("Incomplete profiles; retained previous snapshot. Retry with the same cache.")
    for site in sites:
        del site["days"]
        if site["code"] in REVIEW and "lat" in site:
            del site["lat"], site["lon"]
            site["quality"] = "review"
    snapshot = dict(source=SOURCE, retrieved=retrieved, version=1, dates=dates, sites=sites)
    temp = args.output.with_suffix(".tmp")
    temp.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n")
    temp.replace(args.output)
    print(f"Imported {len(sites)} shelter records, {sum('lat' in s for s in sites)} mapped")


if __name__ == "__main__":
    main()
