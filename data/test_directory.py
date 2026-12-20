import json
import unittest
from collections import Counter

from data.import_directory import OUTPUT, current, parse_report, position, profile


HEADER = """<tr><th>S.No.</th><th>NS Code</th><th>Location of Shelter Homes</th>
<th>Capacity</th><th>17/12/2026</th><th>18/12/2026</th></tr>
<tr><th>Day</th><th>Night</th><th>Day</th><th>Night</th></tr>
<tr><td>RCC BUILDING</td></tr>"""
ROW = """<tr><td>1</td><td>007</td>
<td><a href="#">Test Location</a><span>Private contact 1234567890</span>
<a href="ns-detail.php?nsid=7">Details</a></td>
<td>0</td><td>4</td><td>0</td><td>8</td><td>NA</td></tr>"""


class ImportTests(unittest.TestCase):
    def test_latest_populated_period(self):
        day = current(HEADER + ROW, 1)
        self.assertEqual(day["sites"][0]["nights"], [0, None])
        self.assertEqual(day["dates"], ["2026-12-17", "2026-12-18"])
        self.assertEqual((day["date"], day["period"], day["sites"][0]["occupied"]),
                         ("2026-12-18", "day", 8))
        night = current(HEADER + ROW.replace(">8<", ">NA<"), 1)
        self.assertEqual((night["date"], night["period"], night["sites"][0]["occupied"]),
                         ("2026-12-17", "night", 0))
        self.assertNotIn("Private", json.dumps(day))
        with self.assertRaises(ValueError):
            current(HEADER + ROW)
        with self.assertRaises(ValueError):
            current(HEADER + ROW.replace(">8<", ">-1<"), 1)

    def test_missing_and_zero_are_different(self):
        dates, rows = parse_report(HEADER + ROW)
        self.assertEqual(dates, ["2026-12-17", "2026-12-18"])
        self.assertEqual(rows[0]["name"], "Test Location")
        self.assertEqual(rows[0]["nights"], [0, None])
        self.assertIsNone(rows[0]["capacity"])

    def test_rejects_malformed_report(self):
        for html in (
            HEADER + ROW + ROW,
            HEADER.replace("18/12", "17/12") + ROW,
            HEADER.replace("Night", "Day") + ROW,
            HEADER + ROW.replace("nsid=7", "nsid=8"),
            HEADER + ROW.replace("Test Location", "Private 1234567890"),
            HEADER + ROW.replace("<td>4</td>", ""),
        ):
            with self.subTest(html=html), self.assertRaises(ValueError):
                parse_report(html)

    def test_coordinates_and_contact_exclusion(self):
        html = b"""<script>var lng = 28.55; var lat = 77.24;</script>
        <tr><td>NS Code</td><td>007</td></tr>
        <tr><td>Caretaker</td><td>Private contact</td></tr>
        <tr><td>Caretaker Mobile No.</td><td>1234567890</td></tr>"""
        self.assertEqual(profile("007", html), {"quality": "reversed", "lat": 28.55, "lon": 77.24})
        with self.assertRaises(ValueError):
            profile("008", html)
        self.assertEqual(position("28.5", "77.2")["quality"], "reported")
        self.assertEqual(position("28.5", ""), {"quality": "missing"})
        for lat, lon in [("0", "0"), ("1", "77"), ("nan", "28.5"), ("?", "77.2")]:
            self.assertEqual(position(lat, lon), {"quality": "invalid"})

    def test_checked_in_report(self):
        snapshot = json.loads(OUTPUT.read_text())
        sites = snapshot["sites"]
        self.assertEqual(len(sites), 383)
        self.assertEqual(len({s["code"] for s in sites}), len(sites))
        counts = Counter(s["quality"] for s in sites)
        self.assertEqual(counts, {"reported": 64, "reversed": 108, "invalid": 54, "missing": 146, "review": 11})
        for site in sites:
            self.assertFalse(set(site) - {"code", "type", "name", "purpose", "district", "capacity",
                                          "nights", "lat", "lon", "quality"})
            self.assertEqual(len(site["nights"]), len(snapshot["dates"]))
            if site["quality"] in ("reported", "reversed"):
                self.assertEqual(position(site["lat"], site["lon"])["quality"], "reported")
            else:
                self.assertNotIn("lat", site)
                self.assertNotIn("lon", site)
        index = snapshot["dates"].index("2026-12-17")
        self.assertEqual(sum(s["nights"][index] is None for s in sites), 99)
        self.assertEqual({s["code"]: s["nights"][index] for s in sites if s["code"] in ("128", "129")},
                         {"128": 67, "129": 16})
