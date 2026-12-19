"""Build approximate search pins from a local NewDelhi.osm.pbf (OSM contributors, ODbL).

Each row links a named landmark or nearby DUSIB premise to shelter codes.
No automatic fuzzy joins. Do not interpret these as shelter coordinates.
"""
import json
import sys
from pathlib import Path

from import_directory import OUTPUT, position

LINKS = """
n7138534369 005
136 022 630
n7138632270 064 205
n13647498112 194 195 701 702
n10815246202 196 197 703 704
n10810949337 019 141
w479716409 080 564 588 774
n5743508116 201
n5561806282 213 722
222 248
w265824673 252 253
250 254 255 502 582 662 783
n347688615 258
n915474404 259
179 730 731 732 644
193 733 734 735 765
w28103852 626 681 693
178 628 650
n13270043791 758
n4819415322 501 550 600 601 608 619 620 622 773
n2708265623 505 664 827
n1135153141 507 698
n5426391184 509 675 740
w70258957 539 557 661 669 743
223 544 754 755
104 546 547 571 605 667 668 695 696
098 555 707 713 714
540 576 685
w286838807 581
574 584
n663758748 591 744 759 776 777 857
n5743509251 616
n6497707582 618
536 621
n2707129357 635
n9048226057 637
n906772268 638 711
n301037272 639
130 640
n2809312966 641
n5743509401 642
138 652 653
072 655
n7840142242 656
181 657
238 671
127 672 736
n927873510 673
n5455135431 674 739
218 676 728 742 771
210 679
182 687
n4439250989 691
n2822600901 697
n315999030 705 706
n5741894536 708
w188617256 709
n12864915364 710 748 775
n5575445727 712
n4641398181 717
w1390005706 727
n5567166785 741
n7138493229 745 746
w71435173 747
n5818161009 752
n268381457 761 762
n268381455 764
n600644865 778 779
n600644828 780 781
116 785 786 787
w289405076 788 789 790 791
n7138493195 792 793 794 795 796 797 798 799 800 812 845 846 847 848 849 850
w34404757 813 814 815 816 817 818 858 859 860
n7138534287 819 820 821 822 823 824 825 826 861 862
n5305564098 828 829 830
n563097440 831
575 851 852 853 854 855 856
n5483331962 832
n939107103 833
n2833526642 834
n12973039641 835
w369659755 836
n10857919909 837
n927873481 838
n5426389915 839
n939278431 840 841
n2965813393 842
n2715609617 843
n10815144106 844
"""


def build(path):
    import osmium
    sites = {s["code"]: s for s in json.loads(OUTPUT.read_text())["sites"]}
    links = [line.split() for line in LINKS.strip().splitlines()]
    refs = {line[0] for line in links}
    anchors = {}
    for obj in osmium.FileProcessor(path).with_locations():
        ref = obj.type_str() + str(obj.id)
        if ref not in refs:
            continue
        pts = [obj.location] if obj.is_node() else [n.location for n in obj.nodes]
        anchors[ref] = dict(name=obj.tags.get("name:en") or obj.tags["name"],
                            lat=sum(p.lat for p in pts)/len(pts), lon=sum(p.lon for p in pts)/len(pts))
    result = {}
    for ref, *codes in links:
        point = sites[ref] if ref.isdigit() else anchors[ref]
        loc = position(point["lat"], point["lon"])
        if loc["quality"] != "reported":
            raise ValueError(ref)
        for code in codes:
            if code in result or "lat" in sites[code]:
                raise ValueError(code)
            result[code] = dict(lat=loc["lat"], lon=loc["lon"], name=sites[code]["name"],
                                anchor=point["name"], ref=("NS " if ref.isdigit() else "OSM ") + ref)
    (Path(__file__).resolve().parents[1] / "api/anchors.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    print(len(result), "area references; unresolved:", sorted(set(sites)-result.keys()-
          {code for code, site in sites.items() if "lat" in site}))


if __name__ == "__main__":
    build(sys.argv[1])
