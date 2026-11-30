"""승강기정보센터 시·도 전체 목록에서 우리 회사가 유지관리하는 승강기만 골라 data/otis-sites.json 을 만든다.

업체명으로 바로 검색하는 API가 없어서 시·도 전체(인천 약 5만, 경기 약 25만 대)를 500대씩 받아 거른다.
사용: DATA_GO_KR_KEY=<인증키> python3 scripts/update_company_sites.py
"""
import concurrent.futures as cf, json, os, sys, time, urllib.parse, urllib.request

KEY = os.environ["DATA_GO_KR_KEY"].strip()
COMPANY = "오티스이앤엠"                    # 유지관리업체명에 이 글자가 들어가면 우리 현장
REGIONS = {"인천광역시": ["영종구", "서해구", "검단구"], "경기도": ["김포시"]}
OUT = os.path.join(os.path.dirname(__file__), "..", "data", "otis-sites.json")
BASE = "https://apis.data.go.kr/B553664/ElevatorInformationService/getElevatorListM"

def ymd(v):                                 # 포털이 날짜를 2026-12-01 / 20261201 섞어서 줌 → 하나로
    d = "".join(ch for ch in str(v or "") if ch.isdigit())
    return f"{d[:4]}-{d[4:6]}-{d[6:8]}" if len(d) >= 8 else ""

def page(sido, p):
    q = urllib.parse.urlencode({"serviceKey": KEY, "_type": "json", "numOfRows": 500, "pageNo": p, "sido": sido})
    for i in range(10):                      # 포털이 자주 연결을 끊어서 재시도
        try:
            body = json.loads(urllib.request.urlopen(f"{BASE}?{q}", timeout=60).read())["response"]["body"]
            items = body["items"]["item"] if body.get("items") else []
            return body.get("totalCount", 0), items if isinstance(items, list) else [items]
        except Exception as e:
            print(f"retry {sido} p{p}: {e}", file=sys.stderr); time.sleep(2 + i * 2)
    raise SystemExit(f"{sido} {p}쪽을 받지 못했습니다")

sites = []
for sido, regions in REGIONS.items():
    total, first = page(sido, 1)
    pages = (total + 499) // 500
    with cf.ThreadPoolExecutor(4) as ex:
        rest = list(ex.map(lambda p: page(sido, p)[1], range(2, pages + 1)))
    rows = first + [x for r in rest for x in r]
    print(sido, "total", total, "got", len(rows))
    if len(rows) < total * 0.98:
        raise SystemExit("목록을 다 받지 못해 기존 파일을 그대로 둡니다")
    for it in rows:
        t = (it.get("address1") or "").split()
        if len(t) > 1 and t[1] in regions and COMPANY in (it.get("mntCpnyNm") or ""):
            sites.append({"no": str(it["elevatorNo"]), "region": t[1], "buldNm": it.get("buldNm"), "asign": it.get("elvtrAsignNo"),
                "addr": " ".join(filter(None, [it.get("address1"), it.get("address2")])), "kind": it.get("elvtrKindNm"),
                "expire": ymd(it.get("applcEnDt")), "company": it.get("mntCpnyNm"), "stts": it.get("elvtrStts"),
                "lastInsp": ymd(it.get("lastInspctDe")), "lastKind": it.get("lastInspctKind"), "lastResult": it.get("lastResultNm")})

sites = sorted({s["no"]: s for s in sites}.values(), key=lambda r: (r["region"], r["addr"], str(r["asign"])))
try:                                          # 현장이 그대로면 날짜도 그대로 두어 쓸데없는 커밋을 막는다
    old = json.load(open(OUT, encoding="utf-8"))
except Exception:
    old = {}
data = {"company": "오티스이앤엠코리아", "regions": [r for v in REGIONS.values() for r in v],
        "updated": old.get("updated") if old.get("sites") == sites else time.strftime("%Y-%m-%d"), "sites": sites}
with open(OUT, "w", encoding="utf-8") as f:
    json.dump(data, f, ensure_ascii=False, indent=0)
print("saved", len(sites))
