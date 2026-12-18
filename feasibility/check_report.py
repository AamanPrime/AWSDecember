"""Audit a DUSIB report without retaining personal contact details.

Run with Python 3 and beautifulsoup4: python check_report.py [saved-report.html]
"""
from collections import Counter
from pathlib import Path
import re
import sys
from urllib.request import urlopen

from bs4 import BeautifulSoup


URL = "https://delhishelterboard.in/occupancy-report/"


def parse(html):
    report = BeautifulSoup(html, "html.parser")
    dates = [c.get_text(strip=True) for c in report.select("th,td")
             if re.fullmatch(r"\d{2}/\d{2}/\d{4}", c.get_text(strip=True))]
    if not dates or len(dates) != len(set(dates)):
        raise ValueError("Unexpected or missing date headers")
    rows = {}
    for link in report.select('a[href*="ns-detail.php?nsid="]'):
        cells = link.find_parent("tr").find_all("td", recursive=False)
        if len(cells) != 4 + 2 * len(dates):
            raise ValueError("Unexpected day/night column count")
        code = cells[1].get_text(strip=True)
        if code in rows:
            raise ValueError(f"Duplicate shelter code {code}")
        capacity = int(cells[3].get_text(strip=True))
        nights = [cell.get_text(strip=True) for cell in cells[5::2]]
        rows[code] = (capacity, [None if x == "NA" else int(x) for x in nights])
    if not rows:
        raise ValueError("No shelter records found")
    return dates, rows


if __name__ == "__main__":
    if len(sys.argv) > 1:
        html = Path(sys.argv[1]).read_bytes()
    else:
        with urlopen(URL, timeout=15) as response:
            html = response.read()
    dates, rows = parse(html)
    print(f"{len(rows)} unique shelter codes. Historical counts only.")
    for i, date in enumerate(dates):
        totals = Counter(
            "missing" if counts[i] is None else
            "unknown_capacity" if capacity <= 0 else
            "above_capacity" if counts[i] > capacity else "at_or_below_capacity"
            for capacity, counts in rows.values()
        )
        print(date, dict(totals))
    for code in ("128", "129", "254", "255", "579"):
        if code in rows:
            cap, nights = rows[code]
            print(f"{code}: listed capacity {cap}; nights in date order {nights}")
