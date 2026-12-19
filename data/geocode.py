"""Operator-only Google geocoding pass, local DynamoDB. No request-time lookups."""
import argparse
import collections
import json
import math
import os
import re
import time
from urllib.parse import urlparse

import boto3
import requests

TABLE = "PanaahShifts"
GEO = "ops:geography:v1"
CACHE = "ops:google:coordinates:v1"

# Group floors and numbered tents at the same premise. Preserve distinct gates.
PREMISES = """
005 Shahzada Bagh, Old Rohtak Road
019 Nand Nagri
141 Ram Lila Ground, Nand Nagri
022 630 Phool Mandi, Mori Gate
064 F Block, New Seemapuri
205 Road Number 70, New Seemapuri
080 GTB Chowk, GTB Hospital
564 588 774 Guru Teg Bahadur Hospital, Dilshad Garden
194 195 701 702 Sector 3, Phase III, Dwarka
196 197 703 704 Geeta Colony
201 Shastri Park
213 722 Badarpur Border Toll Plaza
248 Sabzi Mandi, Tilak Nagar
252 253 Dangal Maidan Parking, Chandni Chowk
254 255 502 582 662 783 Sarai Kale Khan ISBT Parking
258 Sector 9, Dwarka
259 Nangloi Railway Station
501 550 600 601 619 620 622 773 AIIMS Gate No 3, Ansari Nagar
608 Raj Griha Vishram Sadan, AIIMS
505 664 827 Raja Garden Flyover
507 698 DDA Park, Nehru Place
509 675 740 Okhla Sabzi Mandi
539 557 661 669 743 Tikona Park, Nizamuddin Flyover
544 754 755 Britannia Chowk, Shakurpur
546 547 571 605 667 668 695 696 Gurudwara Bangla Sahib
555 707 713 714 Old Iron Bridge, Yamuna Bazar
576 685 Meena Bazar, Jama Masjid
581 Lal Bahadur Shastri Hospital, Khichripur
584 AIIMS Metro Station Gate No 2
591 744 759 776 777 857 Welcome Metro Station
616 Lalita Park, Pushta Road, Laxmi Nagar
618 Delhi Police Apartments, Noida Link Road
621 AIIMS, Ansari Nagar
626 Haj Manzil, Asaf Ali Road
681 693 Delhi Stock Exchange, Asaf Ali Road
628 650 Parda Bagh Community Hall, Darya Ganj
635 Munirka, RK Puram Sector 3
637 Lok Nayak Hospital, Delhi Gate
638 Noida Link Road, Mayur Vihar Phase 1
711 Mayur Vihar Phase 1 Metro Station
639 IIT Flyover, Hauz Khas
640 Geeta Colony Shamshan Ghat
641 Ganesh Nagar, East Delhi
642 Chand Cinema, Trilokpuri
644 730 731 732 Avantika, Sector 1, Rohini
652 653 Kali Mandir, Sector 3, Rohini
655 Basti Vikas Kendra, D4 Block, Sultanpuri
656 Jalebi Chowk, Sultanpuri
657 A Block, Sultanpuri
671 Chhatarpur Mandir
672 736 Kalkaji Mandir
673 Kalkaji Mandir Metro Station
674 739 Modi Mill Flyover, Mathura Road
676 728 742 771 Sai Baba Temple, Lodhi Road
679 Mori Gate Bus Terminal
687 ABC Block, Mangolpuri
691 Anand Vihar ISBT
697 Sant Nagar, East of Kailash
705 706 Hyatt Regency, Bhikaji Cama Place
708 Pandav Nagar, East Delhi
709 NTPC Badarpur
710 748 775 IHBAS Hospital, Dilshad Garden
712 Sector 12, RK Puram
717 Holiday Inn, Mayur Vihar
727 Auxilium School, RK Puram Sector 12
733 734 735 Sector 22, Rohini
765 Aman Vihar Police Station, Rohini
741 Yusuf Sarai
745 746 Chacha Nehru Bal Chikitsalaya, Geeta Colony
747 DND Flyway, Mayur Vihar
752 B Block, Mangolpuri
758 Sarai Basti, Old Rohtak Road
761 762 Pratap Nagar Metro Station
764 Rithala Metro Station
778 779 Shivaji Park Metro Station
780 781 Madipur Metro Station
785 786 787 Hanuman Mandir, Yamuna Bazar
788 789 790 791 GB Pant Hospital Gate No 9
792 793 794 795 796 797 798 799 800 812 845 846 847 848 849 850 Sports Injury Centre, Safdarjung Hospital
813 814 815 816 817 818 858 859 860 Dr Ram Manohar Lohia Hospital Gate No 6
819 820 821 822 823 824 825 826 861 862 Lady Hardinge Hospital Gate No 1
828 829 830 Nehru Place Bus Terminal
831 AIIMS Safdarjung Subway
832 NDMC Community Hall, Kidwai Nagar
833 NDMC Community Hall, Laxmi Bai Nagar
834 NDMC Community Hall, Moti Bagh
835 NDMC Community Hall, Mandir Marg
836 NDMC Community Hall, Kaka Nagar
837 NDMC Community Hall, Bapu Dham
838 NDMC Community Hall, Khan Market
839 NDMC Community Hall, Lodhi Road
840 MCD Community Hall, Green Park
841 MCD Primary School, Green Park
842 MCD Primary School, Arjun Nagar, Safdarjung Enclave
843 MCD Primary School, Gautam Nagar
844 MCD Primary School, Humayunpur, Safdarjung Enclave
851 852 853 854 855 856 AIIMS Gate No 4, Ansari Nagar
"""

# Alternate locality queries when the full address returns the wrong district.
AREAS = {
    "022": "Mori Gate, Delhi",
    "248": "Tilak Nagar Market, New Delhi",
    "507": "Nehru Place, New Delhi",
    "539": "Nizamuddin Road Flyover, Delhi",
    "652": "Kali Mata Mandir, Sector 3, Rohini, Delhi",
    "655": "D Block Sultan Puri, Delhi",
    "656": "Jalebi Chowk, Sultanpuri, Delhi 110086",
    "709": "NTPC Eco Park, Badarpur, Delhi",
    "710": "Institute of Human Behaviour and Allied Sciences, Shahdara, Delhi",
    "747": "DND Flyway, Mayur Vihar Phase 1, Delhi 110091",
    "752": "Block B, Mangolpuri, Delhi 110083",
    "778": "Shivaji Park, Punjabi Bagh, Delhi",
    "788": "Govind Ballabh Pant Hospital, New Delhi",
    "792": "Sports Injury Centre, VMMC and Safdarjung Hospital, Ansari Nagar West, New Delhi 110029",
    "813": "Dr. Ram Manohar Lohia Hospital, New Delhi",
    "819": "Lady Hardinge Medical College, New Delhi",
    "831": "AIIMS Flyover, New Delhi",
    "832": "Kidwai Nagar, New Delhi",
    "833": "Laxmi Bai Nagar, New Delhi",
    "836": "Kaka Nagar, New Delhi",
    "837": "Bapu Dham, New Delhi",
    "840": "Green Park, New Delhi",
    "842": "Arjun Nagar, Safdarjung Enclave, New Delhi",
}


def premises():
    seen = set()
    for line in PREMISES.strip().splitlines():
        ids, address = re.fullmatch(r"((?:\d{3} )+)(.+)", line).groups()
        codes = ids.split()
        if seen.intersection(codes):
            raise ValueError("duplicate code")
        seen.update(codes)
        yield codes, address


def client():
    endpoint = os.environ.get("TEAM_ENDPOINT", "http://127.0.0.1:8124")
    url = urlparse(endpoint)
    if url.scheme != "http" or url.hostname != "127.0.0.1":
        raise ValueError("DynamoDB Local required")
    return boto3.client("dynamodb", region_name="ap-south-1", endpoint_url=endpoint,
                        aws_access_key_id="local", aws_secret_access_key="local")


def load(db, name):
    row = db.get_item(TableName=TABLE, Key={"id": {"S": name}}, ConsistentRead=True).get("Item")
    if not row:
        return {}, 0
    return json.loads(row["data"]["B"]), int(row["revision"]["N"])


def save(db, name, data, rev, expiry=None):
    item = {"id": {"S": name}, "revision": {"N": str(rev+1)},
            "data": {"B": json.dumps(data, separators=(",", ":")).encode()}}
    if expiry:
        item["purgeAt"] = {"N": str(expiry)}
    check = dict(ConditionExpression="attribute_not_exists(id)")
    if rev:
        check = dict(ConditionExpression="revision = :rev",
                     ExpressionAttributeValues={":rev": {"N": str(rev)}})
    db.put_item(TableName=TABLE, Item=item, **check)
    return rev+1


def candidate(result, anchor):
    geo = result["geometry"]
    lat, lon = geo["location"]["lat"], geo["location"]["lng"]
    metres = round(math.hypot((lat-anchor["lat"])*111195, (lon-anchor["lon"])*97600))
    components = {t: part["short_name"] for part in result["address_components"] for t in part["types"]}
    if (not result.get("place_id") or not 28.4 <= lat <= 28.89 or not 76.83 <= lon <= 77.36
            or components.get("country") != "IN" or "Delhi" not in result["formatted_address"]
            or metres > 1500 or set(result["types"]) & {"postal_code", "country", "administrative_area_level_1"}):
        return None
    return dict(lat=lat, lon=lon, metres=metres, place=result["place_id"],
                partial=result.get("partial_match", False), precision=geo["location_type"],
                types=result["types"])


def lookup(session, key, query, anchor, fallback=False):
    lat, lon = anchor["lat"], anchor["lon"]
    params = dict(address=query+", Delhi, India", components="country:IN", language="en",
                  bounds=f"{lat-.012:.6f},{lon-.014:.6f}|{lat+.012:.6f},{lon+.014:.6f}", key=key)
    if fallback:
        params = dict(address=query+", India", key=key)
    try:
        response = session.get("https://maps.googleapis.com/maps/api/geocode/json", params=params,
                               timeout=12, allow_redirects=False)
        result = response.json()
    except (requests.RequestException, ValueError):
        raise SystemExit("Geocoder connection failed. Rerun to resume.") from None
    if result.get("status") not in ("OK", "ZERO_RESULTS"):
        raise SystemExit("Geocoder rejected request: " + str(result.get("status"))+" "+
                         result.get("error_message", "").replace(key, "[redacted]")[:250])
    hits = [p for row in result["results"] if (p := candidate(row, anchor))]
    if fallback and hits:
        # These are approximate area links only, never navigation destinations.
        return min(hits, key=lambda row: row["metres"])
    return hits[0] if len(hits) == 1 else None


def link(db, rows, original):
    doc, rev = load(db, GEO)
    changed = 0
    for code, row in rows.items():
        site = doc["Geo"].get(code)
        if (not site or site["quality"] != "area" or site.get("place")
                or site["name"] != original[code]["name"] or site.get("areaPlace") == row.get("place")):
            continue
        if row.get("place"):
            site["areaPlace"] = row["place"]
            changed += 1
    if changed:
        doc["Version"] = rev+1
        save(db, GEO, doc, rev)
    return changed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--retry", action="store_true", help="Retry misses only")
    args = parser.parse_args()
    key = os.environ.get("GOOGLE_MAPS_API_KEY")
    db = client()
    geo = load(db, GEO)[0]["Geo"]
    cache, rev = load(db, CACHE)
    now = int(time.time())
    if cache.get("expires", 0) <= now:
        cache = {"expires": now+27*86400, "results": {}}
    rows = cache["results"]
    calls = 0
    with requests.Session() as http:
        for codes, address in premises():
            pending = [c for c in codes if geo[c]["quality"] == "area" and not geo[c].get("place") and
                       (c not in rows or args.retry and not rows[c].get("place"))]
            if not pending:
                continue
            anchor = geo[pending[0]]
            if not key:
                raise SystemExit("Set GOOGLE_MAPS_API_KEY to resolve uncached addresses")
            if any(geo[c]["ref"] != anchor["ref"] for c in pending):
                raise ValueError("Mixed premises")
            hit = None
            queries = [("shelter-query", "Night Shelter, "+address), ("landmark", address)]
            if codes[0] in AREAS:
                queries.append(("area", AREAS[codes[0]]))
            for level, query in queries:
                calls += 1
                result = lookup(http, key, query, anchor, level == "area")
                if result:
                    if not hit or not result["partial"] or result["metres"] < hit["metres"]:
                        hit = dict(result, source=level)
                    if not result["partial"]:
                        break
            for code in pending:
                rows[code] = dict(hit or {"source": "unresolved"}, checked=now)
            rev = save(db, CACHE, cache, rev, cache["expires"])
            print(pending[0], rows[pending[0]]["source"], (hit or {}).get("metres", "-"))
    print(link(db, rows, geo), "area links updated")
    print(calls, "requests;", collections.Counter(r["source"] for r in rows.values()))


if __name__ == "__main__":
    main()
